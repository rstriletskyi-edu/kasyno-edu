import asyncio
import itertools
import logging
from collections.abc import Callable
from unittest.mock import Mock

from google.api_core.exceptions import RetryError, ServiceUnavailable
from google.auth.exceptions import GoogleAuthError
import pytest

from src.models.leaderboard import LeaderboardCategory, LeaderboardResponse
from src.services.leaderboard_service import LeaderboardService
from src.utils.exceptions import LeaderboardUnavailableError
from tests.fakes.leaderboard import FakeClock, FakeLeaderboardDB, make_user_doc

CREDITS = LeaderboardCategory.CREDITS
QUESTIONS = LeaderboardCategory.QUESTIONS

# Credits:   Bartek 900 > Anna 500 = Celina 500 > Gracz 100  (tie broken by uid)
# Questions: Celina 20 > Anna 12 > Bartek 3 > Gracz 0
SAMPLE_USERS = {
    "uid-anna": make_user_doc(credits=500, correct=12, name="Anna"),
    "uid-bartek": make_user_doc(credits=900, correct=3, name="Bartek"),
    "uid-celina": make_user_doc(credits=500, correct=20, name="Celina"),
    "uid-dawid": make_user_doc(credits=100, correct=0, name=None),  # no display_name
}

ServiceBundle = tuple[LeaderboardService, FakeLeaderboardDB, FakeClock]


@pytest.fixture
def make_service() -> Callable[..., ServiceBundle]:
    def _build(
        users: dict[str, dict[str, object]] | None = None,
        ttl: int = 300,
        **db_kwargs: object,
    ) -> ServiceBundle:
        db = FakeLeaderboardDB(users, **db_kwargs)  # type: ignore[arg-type]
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
    limit: int = 10,
) -> LeaderboardResponse:
    return asyncio.run(service.get_leaderboard(category, uid, limit))


def rows(response: LeaderboardResponse) -> list[tuple[int, str, int]]:
    return [(e.rank, e.display_name, e.value) for e in response.entries]


# --- Ranking ---


def test_credits_ranking_is_sorted_by_credits_descending(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    response = fetch(service, CREDITS)

    assert response.category == CREDITS
    assert rows(response) == [
        (1, "Bartek", 900),
        (2, "Anna", 500),
        (3, "Celina", 500),
        (4, "Gracz", 100),
    ]


def test_questions_ranking_is_sorted_by_correct_answers_descending(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    response = fetch(service, QUESTIONS)

    assert response.category == QUESTIONS
    assert rows(response) == [
        (1, "Celina", 20),
        (2, "Anna", 12),
        (3, "Bartek", 3),
        (4, "Gracz", 0),
    ]


def test_questions_ranking_uses_only_correct_not_answered_or_score(
    make_service: Callable[..., ServiceBundle],
) -> None:
    users = {
        "uid-grinder": make_user_doc(correct=2, answered=500, name="Grinder"),
        "uid-sniper": make_user_doc(correct=9, answered=9, name="Sniper"),
    }
    service, _db, _clock = make_service(users)

    response = fetch(service, QUESTIONS, uid="uid-grinder")

    assert rows(response) == [(1, "Sniper", 9), (2, "Grinder", 2)]


def test_ranks_are_sequential_even_when_values_tie(make_service: Callable[..., ServiceBundle]) -> None:
    users = {uid: make_user_doc(credits=100, name=uid) for uid in ("uid-c", "uid-a", "uid-b")}
    service, _db, _clock = make_service(users)

    response = fetch(service, CREDITS, uid="uid-a")

    assert [e.rank for e in response.entries] == [1, 2, 3]


@pytest.mark.parametrize("order", list(itertools.permutations(["uid-a", "uid-b", "uid-c"])))
def test_ties_are_broken_by_uid_regardless_of_firestore_order(
    make_service: Callable[..., ServiceBundle],
    order: tuple[str, ...],
) -> None:
    users = {uid: make_user_doc(credits=100, correct=4, name=uid) for uid in order}
    service, _db, _clock = make_service(users)

    for category in (CREDITS, QUESTIONS):
        response = fetch(service, category, uid="uid-a")
        assert [e.display_name for e in response.entries] == ["uid-a", "uid-b", "uid-c"]


def test_zero_value_players_are_ranked_and_counted(make_service: Callable[..., ServiceBundle]) -> None:
    users = {
        "uid-a": make_user_doc(correct=0, name="A"),
        "uid-b": make_user_doc(correct=0, name="B"),
        "uid-c": make_user_doc(correct=1, name="C"),
    }
    service, _db, _clock = make_service(users)

    response = fetch(service, QUESTIONS, uid="uid-b")

    assert rows(response) == [(1, "C", 1), (2, "A", 0), (3, "B", 0)]
    assert response.current_user is not None
    assert response.current_user.total_players == 3


def test_empty_users_collection_returns_empty_leaderboard(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service({})

    response = fetch(service, CREDITS)

    assert response.entries == []
    assert response.current_user is None


# --- Limit & current user ---


def test_limit_truncates_entries_to_top_n(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    response = fetch(service, CREDITS, limit=2)

    assert rows(response) == [(1, "Bartek", 900), (2, "Anna", 500)]


def test_limit_larger_than_player_count_returns_everyone(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    response = fetch(service, CREDITS, limit=100)

    assert len(response.entries) == 4


def test_current_user_inside_top_n_is_flagged_in_entries(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    response = fetch(service, CREDITS, uid="uid-anna", limit=3)

    flagged = [e for e in response.entries if e.is_current_user]
    assert [(e.rank, e.display_name) for e in flagged] == [(2, "Anna")]
    assert response.current_user is not None
    assert (
        response.current_user.rank,
        response.current_user.display_name,
        response.current_user.value,
        response.current_user.total_players,
    ) == (2, "Anna", 500, 4)


def test_current_user_outside_top_n_still_gets_rank_and_value(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    response = fetch(service, CREDITS, uid="uid-dawid", limit=2)

    assert len(response.entries) == 2
    assert not any(e.is_current_user for e in response.entries)
    assert response.current_user is not None
    assert (
        response.current_user.rank,
        response.current_user.display_name,
        response.current_user.value,
        response.current_user.total_players,
    ) == (4, "Gracz", 100, 4)


def test_current_user_rank_is_computed_per_category(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    credits_rank = fetch(service, CREDITS, uid="uid-celina").current_user
    questions_rank = fetch(service, QUESTIONS, uid="uid-celina").current_user

    assert credits_rank is not None and questions_rank is not None
    assert (credits_rank.rank, credits_rank.value) == (3, 500)
    assert (questions_rank.rank, questions_rank.value) == (1, 20)


def test_current_user_is_none_when_not_in_snapshot(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    response = fetch(service, CREDITS, uid="uid-registered-after-snapshot")

    assert response.current_user is None
    assert len(response.entries) == 4
    assert not any(e.is_current_user for e in response.entries)


# --- Legacy / malformed documents ---


@pytest.mark.parametrize(
    ("doc", "expected_credits"),
    [
        pytest.param({}, 0, id="empty-document"),
        pytest.param({"credits": 70}, 70, id="credits-only"),
        pytest.param({"credits": 70, "stats": None}, 70, id="stats-null"),
        pytest.param({"credits": 70, "stats": {}}, 70, id="stats-empty"),
        pytest.param({"credits": 70, "stats": {"flashcards": {}}}, 70, id="flashcards-empty"),
        pytest.param({"credits": 70, "stats": {"flashcards": "oops"}}, 70, id="flashcards-not-a-map"),
    ],
)
def test_legacy_documents_default_to_zero_and_fallback_name(
    make_service: Callable[..., ServiceBundle],
    doc: dict[str, object],
    expected_credits: int,
) -> None:
    users = {"uid-legacy": doc, "uid-modern": make_user_doc(credits=10, correct=1, name="Modern")}
    service, _db, _clock = make_service(users)

    credits = fetch(service, CREDITS, uid="uid-legacy")
    questions = fetch(service, QUESTIONS, uid="uid-legacy")

    legacy_credits = next(e for e in credits.entries if e.is_current_user)
    legacy_questions = next(e for e in questions.entries if e.is_current_user)
    assert (legacy_credits.display_name, legacy_credits.value) == ("Gracz", expected_credits)
    assert (legacy_questions.display_name, legacy_questions.value) == ("Gracz", 0)


@pytest.mark.parametrize("bad_name", ["", "   ", None, 123, ["x"]])
def test_blank_or_non_string_display_name_falls_back_to_gracz(
    make_service: Callable[..., ServiceBundle],
    bad_name: object,
) -> None:
    users = {"uid-a": {"credits": 5, "display_name": bad_name}}
    service, _db, _clock = make_service(users)

    response = fetch(service, CREDITS, uid="uid-a")

    assert response.entries[0].display_name == "Gracz"


def test_display_name_is_trimmed(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service({"uid-a": {"credits": 5, "display_name": "  Anna  "}})

    assert fetch(service, CREDITS, uid="uid-a").entries[0].display_name == "Anna"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        pytest.param(448, 448, id="int"),
        pytest.param(448.0, 448, id="whole-float"),
        pytest.param(448.9, 448, id="fractional-float-truncates-like-get_credits"),
        pytest.param("many", 0, id="string"),
        pytest.param(None, 0, id="null"),
        pytest.param(True, 0, id="bool"),
        pytest.param({}, 0, id="map"),
        pytest.param(float("nan"), 0, id="nan"),
        pytest.param(float("inf"), 0, id="infinity"),
    ],
)
def test_credits_value_is_coerced_to_int_or_zero(
    make_service: Callable[..., ServiceBundle],
    raw: object,
    expected: int,
) -> None:
    service, _db, _clock = make_service({"uid-a": {"credits": raw, "display_name": "A"}})

    assert fetch(service, CREDITS, uid="uid-a").entries[0].value == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        pytest.param(7, 7, id="int"),
        pytest.param(2.5, 2, id="float-truncates-like-credits"),
        pytest.param("many", 0, id="string"),
        pytest.param(None, 0, id="null"),
        pytest.param(True, 0, id="bool"),
        pytest.param({}, 0, id="map"),
    ],
)
def test_correct_counter_is_coerced_to_int_or_zero(
    make_service: Callable[..., ServiceBundle],
    raw: object,
    expected: int,
) -> None:
    users = {"uid-a": {"credits": 1, "stats": {"flashcards": {"correct": raw}}}}
    service, _db, _clock = make_service(users)

    assert fetch(service, QUESTIONS, uid="uid-a").entries[0].value == expected


# --- Privacy / Firestore read ---


def test_firestore_projection_requests_only_the_needed_fields(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, db, _clock = make_service(SAMPLE_USERS)

    fetch(service, CREDITS)

    assert len(db.select_calls) == 1
    assert set(db.select_calls[0]) == {"credits", "display_name", "stats.flashcards.correct"}


def test_response_never_contains_emails_or_uids(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    for category in (CREDITS, QUESTIONS):
        response = fetch(service, category, uid="uid-dawid", limit=2)
        payload = response.model_dump_json()

        assert "hidden@example.test" not in payload
        assert "email" not in payload
        assert "uid" not in payload


def test_response_fields_match_the_contract(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS)

    body = fetch(service, CREDITS, uid="uid-anna").model_dump(mode="json")

    assert set(body) == {"category", "entries", "current_user", "updated_at"}
    assert set(body["entries"][0]) == {"rank", "display_name", "value", "is_current_user"}
    assert set(body["current_user"]) == {"rank", "display_name", "value", "total_players"}


# --- Cache ---


def test_service_does_not_touch_firestore_until_first_request() -> None:
    db = FakeLeaderboardDB(SAMPLE_USERS)
    factory = Mock(return_value=db)

    LeaderboardService(db_factory=factory, ttl_seconds=300)

    factory.assert_not_called()
    assert db.stream_calls == 0


def test_first_request_builds_the_snapshot(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, _clock = make_service(SAMPLE_USERS)

    fetch(service, CREDITS)

    assert db.stream_calls == 1


def test_second_request_within_ttl_is_served_from_memory(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, clock = make_service(SAMPLE_USERS)

    fetch(service, CREDITS)
    clock.advance(60)
    fetch(service, CREDITS, uid="uid-bartek")

    assert db.stream_calls == 1


def test_one_firestore_read_serves_both_categories(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, _clock = make_service(SAMPLE_USERS)

    fetch(service, CREDITS)
    fetch(service, QUESTIONS)

    assert db.stream_calls == 1


def test_cache_hit_does_not_show_new_firestore_data_until_expiry(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, db, clock = make_service(SAMPLE_USERS)
    before = fetch(service, CREDITS)

    db.users["uid-anna"] = make_user_doc(credits=5000, name="Anna")
    clock.advance(120)
    during_ttl = fetch(service, CREDITS)

    assert during_ttl == before


@pytest.mark.parametrize(
    ("advance_seconds", "expected_reads"),
    [(299, 1), (300, 2), (301, 2)],
)
def test_snapshot_expires_once_ttl_has_elapsed(
    make_service: Callable[..., ServiceBundle],
    advance_seconds: int,
    expected_reads: int,
) -> None:
    service, db, clock = make_service(SAMPLE_USERS)
    fetch(service, CREDITS)

    clock.advance(advance_seconds)
    fetch(service, CREDITS)

    assert db.stream_calls == expected_reads


def test_refresh_after_expiry_picks_up_new_data_and_timestamp(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, db, clock = make_service(SAMPLE_USERS)
    first = fetch(service, CREDITS)

    db.users["uid-anna"] = make_user_doc(credits=5000, name="Anna")
    clock.advance(301)
    second = fetch(service, CREDITS)

    assert rows(first)[0] == (1, "Bartek", 900)
    assert rows(second)[0] == (1, "Anna", 5000)
    assert second.updated_at > first.updated_at
    assert second.updated_at == clock.utcnow()


def test_updated_at_is_the_snapshot_build_time_and_stable_on_cache_hits(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, _db, clock = make_service(SAMPLE_USERS)
    built_at = clock.utcnow()

    first = fetch(service, CREDITS)
    clock.advance(100)
    second = fetch(service, QUESTIONS)

    assert first.updated_at == built_at
    assert second.updated_at == built_at


def test_ttl_is_configurable(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, clock = make_service(SAMPLE_USERS, ttl=10)
    fetch(service, CREDITS)

    clock.advance(9)
    fetch(service, CREDITS)
    assert db.stream_calls == 1

    clock.advance(2)
    fetch(service, CREDITS)
    assert db.stream_calls == 2


# --- Single-flight refresh ---


def test_concurrent_cold_requests_trigger_a_single_refresh(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, _clock = make_service(SAMPLE_USERS, delay=0.1)

    async def scenario() -> list[LeaderboardResponse]:
        return await asyncio.gather(
            *(service.get_leaderboard(CREDITS, f"uid-{i}", 10) for i in range(10))
        )

    results = asyncio.run(scenario())

    assert db.stream_calls == 1
    assert all(rows(r) == rows(results[0]) for r in results)


def test_concurrent_requests_after_expiry_trigger_a_single_refresh(
    make_service: Callable[..., ServiceBundle],
) -> None:
    service, db, clock = make_service(SAMPLE_USERS, delay=0.1)

    async def scenario() -> None:
        await service.get_leaderboard(CREDITS, "uid-anna", 10)
        clock.advance(301)
        await asyncio.gather(
            *(service.get_leaderboard(QUESTIONS, "uid-anna", 10) for _ in range(10))
        )

    asyncio.run(scenario())

    assert db.stream_calls == 2


def test_refresh_does_not_block_the_event_loop(make_service: Callable[..., ServiceBundle]) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS, delay=0.3)

    async def scenario() -> int:
        ticks = 0

        async def ticker() -> None:
            nonlocal ticks
            while True:
                await asyncio.sleep(0.01)
                ticks += 1

        task = asyncio.create_task(ticker())
        await service.get_leaderboard(CREDITS, "uid-anna", 10)
        task.cancel()
        return ticks

    # The blocking Firestore read must run in a worker thread: while it sleeps for
    # 0.3s the loop keeps ticking (≈30 ticks; a blocked loop would tick ~0 times).
    assert asyncio.run(scenario()) >= 5


# --- Failure handling ---

FIRESTORE_ERRORS = [
    pytest.param(ServiceUnavailable("firestore down"), id="google-api-error"),
    pytest.param(RetryError("retries exhausted", None), id="retry-error"),
    pytest.param(GoogleAuthError("bad credentials"), id="google-auth-error"),
]


@pytest.mark.parametrize("error", FIRESTORE_ERRORS)
def test_failed_refresh_serves_the_stale_snapshot_and_logs(
    make_service: Callable[..., ServiceBundle],
    caplog: pytest.LogCaptureFixture,
    error: Exception,
) -> None:
    service, db, clock = make_service(SAMPLE_USERS)
    first = fetch(service, CREDITS)

    clock.advance(301)
    db.error = error
    with caplog.at_level(logging.ERROR):
        second = fetch(service, CREDITS)

    assert second == first
    assert second.updated_at == first.updated_at
    assert any(record.levelno >= logging.ERROR for record in caplog.records)


def test_failed_refresh_is_retried_on_the_next_request(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, clock = make_service(SAMPLE_USERS)
    fetch(service, CREDITS)

    clock.advance(301)
    db.error = ServiceUnavailable("firestore down")
    fetch(service, CREDITS)
    assert db.stream_calls == 2

    db.error = None
    db.users["uid-anna"] = make_user_doc(credits=5000, name="Anna")
    recovered = fetch(service, CREDITS)

    assert db.stream_calls == 3
    assert rows(recovered)[0] == (1, "Anna", 5000)


@pytest.mark.parametrize("error", FIRESTORE_ERRORS)
def test_failed_first_load_raises_service_unavailable(
    make_service: Callable[..., ServiceBundle],
    error: Exception,
) -> None:
    service, _db, _clock = make_service(SAMPLE_USERS, error=error)

    with pytest.raises(LeaderboardUnavailableError):
        fetch(service, CREDITS)


def test_service_recovers_after_a_failed_first_load(make_service: Callable[..., ServiceBundle]) -> None:
    service, db, _clock = make_service(SAMPLE_USERS, error=ServiceUnavailable("firestore down"))

    with pytest.raises(LeaderboardUnavailableError):
        fetch(service, CREDITS)

    db.error = None
    response = fetch(service, CREDITS)

    assert rows(response)[0] == (1, "Bartek", 900)
