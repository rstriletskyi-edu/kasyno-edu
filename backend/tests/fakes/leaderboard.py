import threading
import time
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone

DEFAULT_START = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)


def make_user_doc(
    credits: object = 0,
    correct: object = 0,
    name: str | None = "Player",
    answered: object | None = None,
) -> dict[str, object]:
    """A full users/{uid} document as written by UserService, including fields that
    must never reach a leaderboard (email, transaction-related stats)."""
    doc: dict[str, object] = {
        "created_at": DEFAULT_START,
        "credits": credits,
        "email": "hidden@example.test",
        "stats": {
            "flashcards": {
                "answered": answered if answered is not None else 3,
                "correct": correct,
                "partial": 0,
                "incorrect": 0,
                "total_score_sum": 999,
                "credits_earned": 999,
            },
            "games": {"blackjack": {"rounds_played": 5}},
        },
    }
    if name is not None:
        doc["display_name"] = name
    return doc


def _project(data: dict[str, object], field_paths: list[str]) -> dict[str, object]:
    """Mimic Firestore's select(): keep only the requested (dotted) field paths."""
    projected: dict[str, object] = {}
    for path in field_paths:
        parts = path.split(".")
        source: object = data
        for part in parts:
            if isinstance(source, dict) and part in source:
                source = source[part]
            else:
                break
        else:
            target = projected
            for part in parts[:-1]:
                target = target.setdefault(part, {})  # type: ignore[assignment]
            target[parts[-1]] = source
    return projected


class FakeUserSnapshot:
    def __init__(self, uid: str, data: dict[str, object]) -> None:
        self.id = uid
        self.exists = True
        self._data = data

    def to_dict(self) -> dict[str, object]:
        return dict(self._data)


class FakeLeaderboardQuery:
    def __init__(self, db: "FakeLeaderboardDB", field_paths: list[str] | None = None) -> None:
        self._db = db
        self._field_paths = field_paths

    def select(self, field_paths: list[str]) -> "FakeLeaderboardQuery":
        self._db.select_calls.append(list(field_paths))
        return FakeLeaderboardQuery(self._db, list(field_paths))

    def stream(self) -> Iterator[FakeUserSnapshot]:
        # A generator, like the real SDK: the read (and any error) happens on iteration.
        with self._db.lock:
            self._db.stream_calls += 1
        if self._db.delay:
            time.sleep(self._db.delay)
        if self._db.error is not None:
            raise self._db.error
        for uid, data in list(self._db.users.items()):
            payload = data if self._field_paths is None else _project(data, self._field_paths)
            yield FakeUserSnapshot(uid, payload)


class FakeLeaderboardDB:
    """In-memory stand-in for the Firestore client used by LeaderboardService.

    Only supports db.collection("users").select([...]).stream().
    """

    def __init__(
        self,
        users: dict[str, dict[str, object]] | None = None,
        *,
        delay: float = 0.0,
        error: Exception | None = None,
    ) -> None:
        self.users: dict[str, dict[str, object]] = dict(users or {})
        self.delay = delay
        self.error = error
        self.select_calls: list[list[str]] = []
        self.stream_calls = 0
        self.lock = threading.Lock()

    def collection(self, name: str) -> FakeLeaderboardQuery:
        assert name == "users", f"leaderboard must only read the users collection, got {name!r}"
        return FakeLeaderboardQuery(self)


class RecordingLeaderboard:
    """Stands in for LeaderboardService inside UserService; records live updates.

    Each call is stored as (uid, {field: value}) with unset (None) fields dropped, so tests
    do not depend on whether UserService passes unchanged fields explicitly as None.
    """

    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.updates: list[tuple[str, dict[str, object]]] = []

    def update_player(
        self,
        uid: str,
        *,
        credits: object = None,
        correct: object = None,
        display_name: object = None,
    ) -> None:
        values = {"credits": credits, "correct": correct, "display_name": display_name}
        self.updates.append((uid, {key: value for key, value in values.items() if value is not None}))
        if self.error is not None:
            raise self.error


class FakeClock:
    """Controllable clock: call it for a monotonic float, use utcnow() for a wall-clock datetime."""

    def __init__(self, start: datetime = DEFAULT_START) -> None:
        self._start = start
        self._offset = 0.0

    def __call__(self) -> float:
        return 1000.0 + self._offset

    def advance(self, seconds: float) -> None:
        self._offset += seconds

    def utcnow(self) -> datetime:
        return self._start + timedelta(seconds=self._offset)
