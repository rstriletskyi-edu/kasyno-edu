import asyncio
import bisect
import logging
import math
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone

from google.api_core.exceptions import GoogleAPICallError, RetryError
from google.auth.exceptions import GoogleAuthError
from google.cloud.firestore import Client

from src.models.leaderboard import (
    CurrentUserRank,
    LeaderboardCategory,
    LeaderboardEntry,
    LeaderboardResponse,
)
from src.utils.exceptions import LeaderboardUnavailableError

logger = logging.getLogger(__name__)

DEFAULT_DISPLAY_NAME = "Gracz"
# Only these fields are read from users/{uid}; emails and other profile data never leave Firestore.
USER_FIELDS = ["credits", "display_name", "stats.flashcards.correct"]


@dataclass
class _Player:
    uid: str
    display_name: str
    credits: int
    correct: int


@dataclass(frozen=True)
class _PlayerUpdate:
    uid: str
    credits: int | None
    correct: int | None
    display_name: str | None


_RANKING_VALUES: dict[LeaderboardCategory, Callable[[_Player], int]] = {
    LeaderboardCategory.CREDITS: lambda player: player.credits,
    LeaderboardCategory.QUESTIONS: lambda player: player.correct,
}


def _to_count(value: object) -> int:
    """Coerce a stored counter to int; anything missing or malformed counts as 0."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0
    if isinstance(value, float) and not math.isfinite(value):
        return 0
    return int(value)


def _to_display_name(value: object) -> str:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return DEFAULT_DISPLAY_NAME


def _parse_player(uid: str, data: dict[str, object]) -> _Player:
    stats = data.get("stats")
    flashcards = stats.get("flashcards") if isinstance(stats, dict) else None
    correct = flashcards.get("correct") if isinstance(flashcards, dict) else None
    return _Player(
        uid=uid,
        display_name=_to_display_name(data.get("display_name")),
        credits=_to_count(data.get("credits")),
        correct=_to_count(correct),
    )


class _Ranking:
    """Players of one category kept sorted by (-value, uid): highest first, ties by uid."""

    def __init__(self, value_of: Callable[[_Player], int], players: list[_Player]) -> None:
        self._value_of = value_of
        self._keys = sorted(self._key(player) for player in players)

    def _key(self, player: _Player) -> tuple[int, str]:
        return (-self._value_of(player), player.uid)

    def __len__(self) -> int:
        return len(self._keys)

    def add(self, player: _Player) -> None:
        bisect.insort(self._keys, self._key(player))

    def remove(self, player: _Player) -> None:
        index = bisect.bisect_left(self._keys, self._key(player))
        del self._keys[index]

    def rank_of(self, player: _Player) -> int:
        return bisect.bisect_left(self._keys, self._key(player)) + 1

    def top(self, limit: int) -> list[tuple[int, str]]:
        return [(-negated_value, uid) for negated_value, uid in self._keys[:limit]]


class _Snapshot:
    def __init__(self, players: list[_Player], built_at: float, updated_at: datetime) -> None:
        self.players = {player.uid: player for player in players}
        self.rankings = {
            category: _Ranking(value_of, players) for category, value_of in _RANKING_VALUES.items()
        }
        self.built_at = built_at
        self.updated_at = updated_at

    def apply(self, update: _PlayerUpdate) -> None:
        player = self.players.get(update.uid)
        if player is None:
            player = _Player(update.uid, DEFAULT_DISPLAY_NAME, 0, 0)
            self.players[update.uid] = player
        else:
            for ranking in self.rankings.values():
                ranking.remove(player)

        if update.credits is not None:
            player.credits = update.credits
        if update.correct is not None:
            player.correct = update.correct
        if update.display_name is not None:
            player.display_name = update.display_name

        for ranking in self.rankings.values():
            ranking.add(player)


class LeaderboardService:
    """Credits and Questions leaderboards kept in process memory (app.state, single worker).

    - UserService calls update_player() after every committed write, so rankings change live.
    - The first request reads all users from Firestore; after ttl_seconds the next request
      reads them again as a safety net (e.g. for edits made in the Firebase console).
    - An asyncio.Lock makes concurrent requests share one Firestore read; a threading.Lock
      protects the snapshot, because UserService runs in FastAPI's thread pool.
    - If a full read fails, the previous snapshot is served.
    """

    def __init__(
        self,
        db_factory: Callable[[], Client],
        ttl_seconds: int,
        *,
        clock: Callable[[], float] = time.monotonic,
        now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self._db_factory = db_factory
        self._ttl_seconds = ttl_seconds
        self._clock = clock
        self._now = now
        self._refresh_lock = asyncio.Lock()
        self._state_lock = threading.Lock()
        self._snapshot: _Snapshot | None = None
        # Updates that arrive while Firestore is being read; replayed onto the new snapshot.
        self._pending_updates: list[_PlayerUpdate] | None = None

    def update_player(
        self,
        uid: str,
        *,
        credits: float | None = None,
        correct: int | None = None,
        display_name: str | None = None,
    ) -> None:
        """Apply a committed change for one player. Values are absolute, not deltas."""
        if credits is None and correct is None and display_name is None:
            return
        update = _PlayerUpdate(
            uid=uid,
            credits=None if credits is None else _to_count(credits),
            correct=None if correct is None else _to_count(correct),
            display_name=None if display_name is None else _to_display_name(display_name),
        )
        with self._state_lock:
            if self._pending_updates is not None:
                self._pending_updates.append(update)
            # Before the first full read there is nothing to update: that read will see the write.
            if self._snapshot is not None:
                self._snapshot.apply(update)

    async def get_leaderboard(
        self,
        category: LeaderboardCategory,
        uid: str,
        limit: int,
    ) -> LeaderboardResponse:
        snapshot = await self._get_snapshot()

        with self._state_lock:
            ranking = snapshot.rankings[category]
            entries = [
                LeaderboardEntry(
                    rank=rank,
                    display_name=snapshot.players[player_uid].display_name,
                    value=value,
                    is_current_user=player_uid == uid,
                )
                for rank, (value, player_uid) in enumerate(ranking.top(limit), start=1)
            ]

            current_user = None
            player = snapshot.players.get(uid)
            if player is not None:
                current_user = CurrentUserRank(
                    rank=ranking.rank_of(player),
                    display_name=player.display_name,
                    value=_RANKING_VALUES[category](player),
                    total_players=len(ranking),
                )

            return LeaderboardResponse(
                category=category,
                entries=entries,
                current_user=current_user,
                updated_at=snapshot.updated_at,
            )

    def _is_fresh(self, snapshot: _Snapshot | None) -> bool:
        return snapshot is not None and self._clock() - snapshot.built_at < self._ttl_seconds

    async def _get_snapshot(self) -> _Snapshot:
        snapshot = self._snapshot
        if self._is_fresh(snapshot):
            return snapshot  # type: ignore[return-value]

        async with self._refresh_lock:
            # Another request may have refreshed while this one waited for the lock.
            snapshot = self._snapshot
            if self._is_fresh(snapshot):
                return snapshot  # type: ignore[return-value]

            with self._state_lock:
                self._pending_updates = []
            try:
                # The Firestore client is blocking; keep the event loop free.
                players = await asyncio.to_thread(self._read_players)
            except (GoogleAPICallError, RetryError, GoogleAuthError):
                with self._state_lock:
                    self._pending_updates = None
                logger.exception("Leaderboard refresh from Firestore failed")
                if snapshot is None:
                    raise LeaderboardUnavailableError() from None
                return snapshot

            fresh = _Snapshot(players, built_at=self._clock(), updated_at=self._now())
            with self._state_lock:
                for update in self._pending_updates or []:
                    fresh.apply(update)
                self._pending_updates = None
                self._snapshot = fresh
            logger.info("Leaderboard refreshed from Firestore: %d players", len(players))
            return fresh

    def _read_players(self) -> list[_Player]:
        documents = self._db_factory().collection("users").select(USER_FIELDS).stream()
        return [_parse_player(document.id, document.to_dict() or {}) for document in documents]
