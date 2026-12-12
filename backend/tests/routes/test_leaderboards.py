import asyncio
from collections.abc import Callable
from datetime import datetime, timezone
from unittest.mock import Mock

from fastapi.testclient import TestClient
import pytest

from src.dependencies import get_leaderboard_service
from src.models.leaderboard import (
    CurrentUserRank,
    LeaderboardCategory,
    LeaderboardEntry,
    LeaderboardResponse,
)
from src.services.leaderboard_service import LeaderboardService
from src.utils.exceptions import LeaderboardUnavailableError
from tests.fakes.auth import AUTH_HEADERS, DEFAULT_UID, INVALID_AUTH_HEADERS
from tests.fakes.firestore import FakeFirestoreDB
from tests.fakes.leaderboard import FakeLeaderboardDB, make_user_doc

UPDATED_AT = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)


def build_response(
    category: LeaderboardCategory = LeaderboardCategory.CREDITS,
    with_current_user: bool = True,
) -> LeaderboardResponse:
    return LeaderboardResponse(
        category=category,
        entries=[
            LeaderboardEntry(rank=1, display_name="Bartek", value=900, is_current_user=False),
            LeaderboardEntry(rank=2, display_name="Learner", value=500, is_current_user=True),
        ],
        current_user=(
            CurrentUserRank(rank=2, display_name="Learner", value=500, total_players=4)
            if with_current_user
            else None
        ),
        updated_at=UPDATED_AT,
    )


class RecordingLeaderboardService:
    """Stands in for LeaderboardService; records how the route called it."""

    def __init__(
        self,
        response: LeaderboardResponse | None = None,
        error: Exception | None = None,
    ) -> None:
        self.response = response
        self.error = error
        self.calls: list[tuple[LeaderboardCategory, str, int]] = []

    async def get_leaderboard(
        self, category: LeaderboardCategory, uid: str, limit: int
    ) -> LeaderboardResponse:
        self.calls.append((category, uid, limit))
        if self.error is not None:
            raise self.error
        assert self.response is not None
        return self.response


@pytest.fixture
def leaderboard_client(
    make_client: Callable[..., TestClient],
    verify_token: Mock,
) -> Callable[..., tuple[TestClient, RecordingLeaderboardService]]:
    def _open(
        response: LeaderboardResponse | None = None,
        error: Exception | None = None,
    ) -> tuple[TestClient, RecordingLeaderboardService]:
        service = RecordingLeaderboardService(response or build_response(), error)
        client = make_client(state_overrides={"leaderboard_service": service})
        return client, service

    return _open


# --- Auth ---


@pytest.mark.parametrize("category", ["credits", "questions"])
@pytest.mark.parametrize("authorization", INVALID_AUTH_HEADERS)
def test_leaderboards_require_bearer_token(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
    verify_token: Mock,
    authorization: str | None,
    category: str,
) -> None:
    client, service = leaderboard_client()
    headers = {"Authorization": authorization} if authorization is not None else {}

    response = client.get(f"/api/leaderboards/{category}", headers=headers)

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    verify_token.assert_not_called()
    assert service.calls == []


@pytest.mark.parametrize("category", ["credits", "questions"])
def test_leaderboards_reject_unverified_email(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
    verify_token: Mock,
    category: str,
) -> None:
    verify_token.return_value["email_verified"] = False
    client, service = leaderboard_client()

    response = client.get(f"/api/leaderboards/{category}", headers=AUTH_HEADERS)

    assert response.status_code == 403
    assert response.json() == {"detail": "Email verification required"}
    assert service.calls == []


def test_leaderboards_openapi_declares_bearer_security(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
) -> None:
    client, _service = leaderboard_client()

    schema = client.get("/openapi.json").json()

    assert schema["paths"]["/api/leaderboards/{category}"]["get"]["security"] == [{"HTTPBearer": []}]


# --- Success ---


@pytest.mark.parametrize("category", ["credits", "questions"])
def test_leaderboard_returns_the_service_response(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
    category: str,
) -> None:
    client, _service = leaderboard_client(build_response(LeaderboardCategory(category)))

    response = client.get(f"/api/leaderboards/{category}", headers=AUTH_HEADERS)

    assert response.status_code == 200
    assert response.json() == {
        "category": category,
        "entries": [
            {"rank": 1, "display_name": "Bartek", "value": 900, "is_current_user": False},
            {"rank": 2, "display_name": "Learner", "value": 500, "is_current_user": True},
        ],
        "current_user": {
            "rank": 2,
            "display_name": "Learner",
            "value": 500,
            "total_players": 4,
        },
        "updated_at": "2026-11-30T12:00:00Z",
    }


def test_current_user_is_null_when_player_not_in_snapshot(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
) -> None:
    client, _service = leaderboard_client(build_response(with_current_user=False))

    response = client.get("/api/leaderboards/credits", headers=AUTH_HEADERS)

    assert response.status_code == 200
    assert response.json()["current_user"] is None


def test_leaderboard_response_is_not_cacheable_by_clients(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
) -> None:
    client, _service = leaderboard_client()

    response = client.get("/api/leaderboards/credits", headers=AUTH_HEADERS)

    # The body contains the caller's own rank, so it must not be stored by shared caches.
    assert response.headers["cache-control"] == "no-store"


# --- Parameters ---


def test_default_limit_is_10(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
) -> None:
    client, service = leaderboard_client()

    client.get("/api/leaderboards/credits", headers=AUTH_HEADERS)

    assert service.calls == [(LeaderboardCategory.CREDITS, DEFAULT_UID, 10)]


@pytest.mark.parametrize("limit", [1, 25, 100])
def test_valid_limit_is_passed_to_the_service(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
    limit: int,
) -> None:
    client, service = leaderboard_client()

    response = client.get(f"/api/leaderboards/questions?limit={limit}", headers=AUTH_HEADERS)

    assert response.status_code == 200
    assert service.calls == [(LeaderboardCategory.QUESTIONS, DEFAULT_UID, limit)]


@pytest.mark.parametrize("limit", ["0", "-1", "101", "abc", "1.5", ""])
def test_invalid_limit_returns_422(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
    limit: str,
) -> None:
    client, service = leaderboard_client()

    response = client.get(f"/api/leaderboards/credits?limit={limit}", headers=AUTH_HEADERS)

    assert response.status_code == 422
    assert service.calls == []


@pytest.mark.parametrize("category", ["gold", "CREDITS", "flashcards", "credits%20", "0"])
def test_invalid_category_returns_422(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
    category: str,
) -> None:
    client, service = leaderboard_client()

    response = client.get(f"/api/leaderboards/{category}", headers=AUTH_HEADERS)

    assert response.status_code == 422
    assert service.calls == []


def test_player_identity_comes_from_the_token_not_the_query(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
) -> None:
    client, service = leaderboard_client()

    client.get("/api/leaderboards/credits?uid=someone-else&user_id=someone-else", headers=AUTH_HEADERS)

    assert [uid for _category, uid, _limit in service.calls] == [DEFAULT_UID]


# --- Errors ---


def test_service_unavailable_maps_to_503(
    leaderboard_client: Callable[..., tuple[TestClient, RecordingLeaderboardService]],
) -> None:
    client, _service = leaderboard_client(error=LeaderboardUnavailableError())

    response = client.get("/api/leaderboards/credits", headers=AUTH_HEADERS)

    assert response.status_code == 503
    assert response.json() == {"detail": "Leaderboard temporarily unavailable"}


# --- Wiring ---


def test_app_registers_a_leaderboard_service_on_app_state(client: TestClient) -> None:
    assert isinstance(client.app.state.leaderboard_service, LeaderboardService)


def test_get_leaderboard_service_returns_the_app_state_instance(client: TestClient) -> None:
    request = Mock()
    request.app = client.app

    assert get_leaderboard_service(request) is client.app.state.leaderboard_service


# --- End to end: real service + fake Firestore ---


def test_end_to_end_ranking_with_current_user_outside_top_n(
    make_client: Callable[..., TestClient],
    verify_token: Mock,
) -> None:
    db = FakeLeaderboardDB(
        {
            "u-1": make_user_doc(credits=900, name="Bartek"),
            "u-2": make_user_doc(credits=700, name="Anna"),
            "u-3": make_user_doc(credits=300, name="Celina"),
            DEFAULT_UID: make_user_doc(credits=10, name="Learner"),
        }
    )
    service = LeaderboardService(db_factory=lambda: db, ttl_seconds=300)
    client = make_client(state_overrides={"leaderboard_service": service})

    response = client.get("/api/leaderboards/credits?limit=2", headers=AUTH_HEADERS)

    assert response.status_code == 200
    body = response.json()
    assert [(e["rank"], e["display_name"], e["value"]) for e in body["entries"]] == [
        (1, "Bartek", 900),
        (2, "Anna", 700),
    ]
    assert not any(e["is_current_user"] for e in body["entries"])
    assert body["current_user"] == {
        "rank": 4,
        "display_name": "Learner",
        "value": 10,
        "total_players": 4,
    }
    assert "hidden@example.test" not in response.text


def test_end_to_end_questions_ranking_and_cache_across_requests(
    make_client: Callable[..., TestClient],
    verify_token: Mock,
) -> None:
    db = FakeLeaderboardDB(
        {
            "u-1": make_user_doc(credits=1, correct=4, name="Anna"),
            DEFAULT_UID: make_user_doc(credits=2, correct=9, name="Learner"),
        }
    )
    service = LeaderboardService(db_factory=lambda: db, ttl_seconds=300)
    client = make_client(state_overrides={"leaderboard_service": service})

    first = client.get("/api/leaderboards/questions", headers=AUTH_HEADERS)
    second = client.get("/api/leaderboards/credits", headers=AUTH_HEADERS)

    assert first.status_code == second.status_code == 200
    assert first.json()["entries"][0] == {
        "rank": 1,
        "display_name": "Learner",
        "value": 9,
        "is_current_user": True,
    }
    assert second.json()["entries"][0]["display_name"] == "Learner"
    assert db.stream_calls == 1


# --- Live updates wired through the app ---


def test_new_registration_appears_in_the_leaderboard_without_a_firestore_reread(
    make_client: Callable[..., TestClient],
    verify_token: Mock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    users_db = FakeFirestoreDB(exists=False)
    monkeypatch.setattr("src.dependencies.get_firestore", lambda: users_db)
    leaderboard_db = FakeLeaderboardDB(
        {
            "u-1": make_user_doc(credits=900, name="Bartek"),
            "u-2": make_user_doc(credits=700, name="Anna"),
        }
    )
    service = LeaderboardService(db_factory=lambda: leaderboard_db, ttl_seconds=3600)
    client = make_client(state_overrides={"leaderboard_service": service})

    before = client.get("/api/leaderboards/credits", headers=AUTH_HEADERS).json()
    registered = client.post("/api/auth/register", headers=AUTH_HEADERS)
    after = client.get("/api/leaderboards/credits", headers=AUTH_HEADERS).json()

    assert before["current_user"] is None
    assert registered.status_code == 201
    assert after["current_user"] == {
        "rank": 3,
        "display_name": "Learner",
        "value": 0,
        "total_players": 3,
    }
    assert leaderboard_db.stream_calls == 1


def test_username_chosen_at_registration_is_shown_in_both_leaderboards(
    make_client: Callable[..., TestClient],
    verify_token: Mock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    users_db = FakeFirestoreDB(exists=False)
    monkeypatch.setattr("src.dependencies.get_firestore", lambda: users_db)
    leaderboard_db = FakeLeaderboardDB({"u-1": make_user_doc(credits=900, correct=5, name="Bartek")})
    service = LeaderboardService(db_factory=lambda: leaderboard_db, ttl_seconds=3600)
    client = make_client(state_overrides={"leaderboard_service": service})

    client.get("/api/leaderboards/credits", headers=AUTH_HEADERS)  # warm the cache
    registered = client.post(
        "/api/auth/register", headers=AUTH_HEADERS, json={"username": "LuckyAce"}
    )
    credits = client.get("/api/leaderboards/credits", headers=AUTH_HEADERS).json()
    questions = client.get("/api/leaderboards/questions", headers=AUTH_HEADERS).json()

    assert registered.status_code == 201
    for board in (credits, questions):
        assert board["current_user"] == {
            "rank": 2,
            "display_name": "LuckyAce",
            "value": 0,
            "total_players": 2,
        }
    assert leaderboard_db.stream_calls == 1


def test_profile_written_at_registration_has_every_field_the_leaderboard_refresh_reads(
    make_client: Callable[..., TestClient],
    verify_token: Mock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    users_db = FakeFirestoreDB(exists=False)
    monkeypatch.setattr("src.dependencies.get_firestore", lambda: users_db)
    client = make_client()
    assert (
        client.post(
            "/api/auth/register", headers=AUTH_HEADERS, json={"username": "LuckyAce"}
        ).status_code
        == 201
    )
    written = users_db.user_doc.create_calls[0]

    # The hourly full refresh reads users/{uid} straight from Firestore: feed it the
    # exact document registration wrote (no stats yet -> 0 correct answers).
    service = LeaderboardService(
        db_factory=lambda: FakeLeaderboardDB({DEFAULT_UID: written}), ttl_seconds=3600
    )
    for category in (LeaderboardCategory.CREDITS, LeaderboardCategory.QUESTIONS):
        response = asyncio.run(service.get_leaderboard(category, DEFAULT_UID, limit=10))
        assert [(e.rank, e.display_name, e.value) for e in response.entries] == [
            (1, "LuckyAce", 0)
        ]


def test_app_passes_the_leaderboard_to_the_evaluation_service(client: TestClient) -> None:
    # EvaluationService builds its own UserService for flashcard rewards; without this
    # wiring the Questions leaderboard would only change on the hourly full refresh.
    state = client.app.state
    assert state.evaluation_service._leaderboard is state.leaderboard_service
