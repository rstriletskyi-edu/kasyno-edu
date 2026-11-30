"""Live updates: UserService pushes committed values into the in-memory leaderboard.

The full Firestore read stays as a safety net, once per TTL (default 1 hour).
"""

import asyncio
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
import sys
import threading

import pytest

from src.models.leaderboard import LeaderboardCategory, LeaderboardResponse
from src.services.leaderboard_service import LeaderboardService
from tests.fakes.leaderboard import FakeClock, FakeLeaderboardDB, make_user_doc

CREDITS = LeaderboardCategory.CREDITS
QUESTIONS = LeaderboardCategory.QUESTIONS

# Credits:   Bartek 900 > Anna 500 = Celina 500 > Gracz 100
# Questions: Celina 20 > Anna 12 > Bartek 3 > Gracz 0
SAMPLE_USERS = {
    "uid-anna": make_user_doc(credits=500, correct=12, name="Anna"),
    "uid-bartek": make_user_doc(credits=900, correct=3, name="Bartek"),
    "uid-celina": make_user_doc(credits=500, correct=20, name="Celina"),
    "uid-dawid": make_user_doc(credits=100, correct=0, name=None),
}

ServiceBundle = tuple[LeaderboardService, FakeLeaderboardDB, FakeClock]


@pytest.fixture
def make_service() -> Callable[..., ServiceBundle]:
    def _build(
        users: dict[str, dict[str, object]] | None = None,
        ttl: int = 3600,
        **db_kwargs: object,
    ) -> ServiceBundle:
        db = FakeLeaderboardDB(users if users is not None else SAMPLE_USERS, **db_kwargs)  # type: ignore[arg-type]
        clock = FakeClock()
        service = LeaderboardService(
            db_factory=lambda: db,
            ttl_seconds=ttl,
            clock=clock,
            now=clock.utcnow,
        )
        return service, db, clock

    return _build


def fetch(
    service: LeaderboardService,
    category: LeaderboardCategory = CREDITS,
    uid: str = "uid-anna",
    limit: int = 100,
) -> LeaderboardResponse:
    return asyncio.run(service.get_leaderboard(category, uid, limit))


def rows(response: LeaderboardResponse) -> list[tuple[int, str, int]]:
    return [(e.rank, e.display_name, e.value) for e in response.entries]


# --- Before the first snapshot ---


def test_update_before_first_request_is_ignored_and_firestore_is_read(
    make_service: Callable[..., ServiceBundle],
) -> None:
    # The write is already committed in Firestore, so the first full read will include it.
    service, db, _clock = make_service()

    service.update_player("uid-anna", credits=5000)
    response = fetch(service)

    assert db.stream_calls == 1
    assert rows(response)[0] == (1, "Bartek", 900)


# --- Applying updates to the snapshot ---


def test_credits_update_moves_player_up_without_reading_firestore(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, db, _clock = make_service()
    fetch(service)

    service.update_player("uid-dawid", credits=700)
    response = fetch(service, CREDITS, uid="uid-dawid")

    assert rows(response) == [
        (1, "Bartek", 900),
        (2, "Gracz", 700),
        (3, "Anna", 500),
        (4, "Celina", 500),
    ]
    assert response.current_user is not None
    assert (response.current_user.rank, response.current_user.value) == (2, 700)
    assert db.stream_calls == 1


def test_credits_update_moves_player_down_after_a_lost_bet(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, db, _clock = make_service()
    fetch(service)

    service.update_player("uid-bartek", credits=10)  # e.g. blackjack wager deducted
    response = fetch(service, CREDITS, uid="uid-bartek")

    assert rows(response) == [
        (1, "Anna", 500),
        (2, "Celina", 500),
        (3, "Gracz", 100),
        (4, "Bartek", 10),
    ]
    assert db.stream_calls == 1


def test_correct_update_changes_only_the_questions_ranking(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, _clock = make_service()
    credits_before = fetch(service, CREDITS)

    service.update_player("uid-bartek", correct=50)

    assert rows(fetch(service, QUESTIONS))[0] == (1, "Bartek", 50)
    assert rows(fetch(service, CREDITS)) == rows(credits_before)


def test_flashcard_update_changes_both_rankings_at_once(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, _clock = make_service()
    fetch(service)

    service.update_player("uid-dawid", credits=1000, correct=21)

    assert rows(fetch(service, CREDITS))[0] == (1, "Gracz", 1000)
    assert rows(fetch(service, QUESTIONS))[0] == (1, "Gracz", 21)


def test_display_name_update_changes_the_name_in_both_rankings(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, _clock = make_service()
    fetch(service)

    service.update_player("uid-dawid", display_name="Dawid")

    credits = fetch(service, CREDITS, uid="uid-dawid")
    questions = fetch(service, QUESTIONS, uid="uid-dawid")
    assert rows(credits)[3] == (4, "Dawid", 100)
    assert rows(questions)[3] == (4, "Dawid", 0)
    assert credits.current_user is not None and credits.current_user.display_name == "Dawid"


def test_update_with_no_values_changes_nothing(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service()
    before = fetch(service)

    service.update_player("uid-anna")
    service.update_player("uid-not-in-snapshot")

    assert fetch(service) == before


def test_ties_after_an_update_are_still_broken_by_uid(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, _clock = make_service()
    fetch(service)

    service.update_player("uid-celina", credits=900)

    assert [name for _rank, name, _value in rows(fetch(service))][:2] == ["Bartek", "Celina"]


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        pytest.param(125.0, 125, id="whole-float-from-add_credits"),
        pytest.param(125.9, 125, id="fractional-float-truncates"),
        pytest.param(float("nan"), 0, id="nan"),
        pytest.param(True, 0, id="bool"),
    ],
)
def test_updated_values_are_coerced_like_firestore_values(
    make_service: Callable[..., ServiceBundle],
    raw: object,
    expected: int,
) -> None:
    service, _db, _clock = make_service({"uid-a": make_user_doc(credits=1, name="A")})
    fetch(service, uid="uid-a")

    service.update_player("uid-a", credits=raw)  # type: ignore[arg-type]

    assert fetch(service, uid="uid-a").entries[0].value == expected


def test_update_does_not_change_updated_at(make_service: Callable[..., ServiceBundle]) -> None:
    # updated_at means "last full read from Firestore", not "last change".
    service, _db, clock = make_service()
    before = fetch(service)

    clock.advance(60)
    service.update_player("uid-dawid", credits=700)

    assert fetch(service).updated_at == before.updated_at


# --- New players ---


def test_unknown_player_is_added_to_both_rankings(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, _clock = make_service()
    fetch(service)

    service.update_player("uid-new", credits=0, display_name="Nowy")
    credits = fetch(service, CREDITS, uid="uid-new")
    questions = fetch(service, QUESTIONS, uid="uid-new")

    assert credits.current_user is not None and questions.current_user is not None
    assert (credits.current_user.rank, credits.current_user.display_name, credits.current_user.value) == (
        5,
        "Nowy",
        0,
    )
    assert credits.current_user.total_players == 5
    assert (questions.current_user.value, questions.current_user.total_players) == (0, 5)
    assert db.stream_calls == 1


def test_unknown_player_without_a_name_is_shown_as_gracz(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, _clock = make_service({})
    fetch(service)

    service.update_player("uid-new", credits=0)

    assert rows(fetch(service, uid="uid-new")) == [(1, "Gracz", 0)]


# --- Safety-net full refresh ---


def test_full_refresh_after_ttl_replaces_in_memory_values_with_firestore(
    make_service: Callable[..., ServiceBundle],
) -> None:
    # e.g. a value edited by hand in the Firebase console never goes through UserService.
    service, db, clock = make_service(ttl=3600)
    fetch(service)
    service.update_player("uid-anna", credits=5000)
    assert rows(fetch(service))[0] == (1, "Anna", 5000)

    clock.advance(3600)
    response = fetch(service)

    assert db.stream_calls == 2
    assert rows(response)[0] == (1, "Bartek", 900)


def test_update_during_the_first_full_read_is_not_lost(
    make_service: Callable[..., ServiceBundle],
) -> None:
    # Firestore is read before the update lands, so the read alone would miss it.
    service, db, _clock = make_service(delay=0.2)

    async def scenario() -> LeaderboardResponse:
        refresh = asyncio.create_task(service.get_leaderboard(CREDITS, "uid-anna", 100))
        await asyncio.sleep(0.05)
        await asyncio.to_thread(service.update_player, "uid-anna", credits=5000)
        await refresh
        return await service.get_leaderboard(CREDITS, "uid-anna", 100)

    response = asyncio.run(scenario())

    assert db.stream_calls == 1
    assert rows(response)[0] == (1, "Anna", 5000)


def test_update_during_a_safety_refresh_is_not_lost(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, db, clock = make_service(delay=0.2)

    async def scenario() -> LeaderboardResponse:
        await service.get_leaderboard(CREDITS, "uid-anna", 100)
        clock.advance(3600)
        refresh = asyncio.create_task(service.get_leaderboard(CREDITS, "uid-anna", 100))
        await asyncio.sleep(0.05)
        await asyncio.to_thread(service.update_player, "uid-dawid", credits=7000)
        await refresh
        return await service.get_leaderboard(CREDITS, "uid-dawid", 100)

    response = asyncio.run(scenario())

    assert db.stream_calls == 2
    assert rows(response)[0] == (1, "Gracz", 7000)


# --- Thread safety ---


@pytest.fixture
def frequent_thread_switches() -> Iterator[None]:
    # Make the interpreter switch threads very often so unsynchronised code actually races.
    previous = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)
    yield
    sys.setswitchinterval(previous)


@pytest.mark.usefixtures("frequent_thread_switches")
def test_concurrent_updates_from_many_threads_keep_the_ranking_consistent(
    make_service: Callable[..., ServiceBundle],
) -> None:
    # UserService runs in FastAPI's thread pool, so updates arrive from many threads at once.
    # Races are probabilistic, so the scenario runs several times on a fresh leaderboard.
    workers, players_per_worker = 8, 20

    for _attempt in range(5):
        service, _db, _clock = make_service()
        fetch(service)
        start_together = threading.Barrier(workers)

        def worker(w: int) -> None:
            start_together.wait()
            for i in range(players_per_worker):
                uid = f"uid-w{w}-{i:03d}"
                service.update_player(uid, credits=i, display_name=uid)
                service.update_player(uid, credits=i + 1)
                service.update_player(uid, credits=i * 10 + w, correct=i)
                # Many threads moving the same player is where an unlocked ranking corrupts.
                for j in range(150):
                    service.update_player("uid-anna", credits=(i * 7 + j + w) % 600)

        with ThreadPoolExecutor(max_workers=workers) as pool:
            list(pool.map(worker, range(workers)))
        service.update_player("uid-anna", credits=123456)

        for category in (CREDITS, QUESTIONS):
            response = fetch(service, category, uid="uid-w3-007", limit=1000)
            values = [e.value for e in response.entries]

            assert [e.rank for e in response.entries] == list(range(1, len(values) + 1))
            assert values == sorted(values, reverse=True)
            assert len(values) == 4 + workers * players_per_worker
            assert response.current_user is not None
            assert response.current_user.total_players == len(values)
            assert response.entries[response.current_user.rank - 1].is_current_user

        credits = fetch(service, CREDITS, uid="uid-w3-007", limit=1000)
        assert rows(credits)[0] == (1, "Anna", 123456)
        assert credits.current_user is not None and credits.current_user.value == 73
