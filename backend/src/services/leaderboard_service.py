import asyncio
import logging
import math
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


@dataclass(frozen=True)
class _Player:
    uid: str
    display_name: str
    credits: int
    correct: int


@dataclass(frozen=True)
class _Ranking:
    players: list[_Player]
    values: list[int]
    rank_by_uid: dict[str, int]


@dataclass(frozen=True)
class _Snapshot:
    rankings: dict[LeaderboardCategory, _Ranking]
    built_at: float
    updated_at: datetime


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


def _build_ranking(players: list[_Player], value_of: Callable[[_Player], int]) -> _Ranking:
    # Highest value first; ties are broken by uid so the order never depends on Firestore.
    ordered = sorted(players, key=lambda player: (-value_of(player), player.uid))
    return _Ranking(
        players=ordered,
        values=[value_of(player) for player in ordered],
        rank_by_uid={player.uid: rank for rank, player in enumerate(ordered, start=1)},
    )


class LeaderboardService:
    """Credits and Questions leaderboards from one cached Firestore snapshot.

    The snapshot lives in process memory (app.state, single Uvicorn worker) and is rebuilt
    lazily on the first request after the TTL expires. An asyncio.Lock makes concurrent
    requests share one refresh. If a refresh fails, the previous snapshot is served.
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
        self._lock = asyncio.Lock()
        self._snapshot: _Snapshot | None = None

    async def get_leaderboard(
        self,
        category: LeaderboardCategory,
        uid: str,
        limit: int,
    ) -> LeaderboardResponse:
        snapshot = await self._get_snapshot()
        ranking = snapshot.rankings[category]

        entries = [
            LeaderboardEntry(
                rank=rank,
                display_name=player.display_name,
                value=value,
                is_current_user=player.uid == uid,
            )
            for rank, (player, value) in enumerate(
                zip(ranking.players[:limit], ranking.values[:limit]), start=1
            )
        ]

        current_user = None
        rank = ranking.rank_by_uid.get(uid)
        if rank is not None:
            current_user = CurrentUserRank(
                rank=rank,
                display_name=ranking.players[rank - 1].display_name,
                value=ranking.values[rank - 1],
                total_players=len(ranking.players),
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

        async with self._lock:
            # Another request may have refreshed while this one waited for the lock.
            snapshot = self._snapshot
            if self._is_fresh(snapshot):
                return snapshot  # type: ignore[return-value]

            try:
                # The Firestore client is blocking; keep the event loop free.
                players = await asyncio.to_thread(self._read_players)
            except (GoogleAPICallError, RetryError, GoogleAuthError):
                logger.exception("Leaderboard refresh from Firestore failed")
                if snapshot is None:
                    raise LeaderboardUnavailableError() from None
                return snapshot

            self._snapshot = _Snapshot(
                rankings={
                    category: _build_ranking(players, value_of)
                    for category, value_of in _RANKING_VALUES.items()
                },
                built_at=self._clock(),
                updated_at=self._now(),
            )
            return self._snapshot

    def _read_players(self) -> list[_Player]:
        documents = self._db_factory().collection("users").select(USER_FIELDS).stream()
        return [_parse_player(document.id, document.to_dict() or {}) for document in documents]
