from collections.abc import Callable
from unittest.mock import Mock

from fastapi.testclient import TestClient
from google.api_core.exceptions import PermissionDenied as FirestorePermissionDenied
import pytest

from src.dependencies import get_user_service
from src.services.user_service import UserService
from tests.fakes.auth import AUTH_HEADERS, DEFAULT_UID, INVALID_AUTH_HEADERS, UNSAFE_UIDS
from tests.fakes.firestore import FakeFirestoreDB


@pytest.fixture
def users_client(
    make_client: Callable[..., TestClient],
    make_firestore_db: Callable[..., FakeFirestoreDB],
    verify_token: Mock,
) -> Callable[..., tuple[TestClient, FakeFirestoreDB]]:
    def _open(**db_kwargs: object) -> tuple[TestClient, FakeFirestoreDB]:
        db = make_firestore_db(**db_kwargs)
        client = make_client(
            dependency_overrides={get_user_service: lambda: UserService(db)}
        )
        return client, db

    return _open


def test_get_my_stats_returns_zeroed_defaults_for_legacy_user(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
) -> None:
    client, db = users_client(credits=25)

    response = client.get("/api/users/me/stats", headers=AUTH_HEADERS)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "flashcards": {
            "answered": 0,
            "correct": 0,
            "partial": 0,
            "incorrect": 0,
            "total_score_sum": 0,
            "credits_earned": 0,
            "average_score": 0.0,
            "accuracy_rate": 0.0,
        },
        "games": {
            "ruleta": {
                "rounds_played": 0,
                "games_won": 0,
                "total_wagered": 0,
                "total_payout": 0,
                "net_credits": 0,
                "biggest_bet": 0,
                "biggest_win": 0,
            },
            "slots": {
                "rounds_played": 0,
                "games_won": 0,
                "total_wagered": 0,
                "total_payout": 0,
                "net_credits": 0,
                "biggest_bet": 0,
                "biggest_win": 0,
            },
            "blackjack": {
                "rounds_played": 0,
                "games_won": 0,
                "total_wagered": 0,
                "total_payout": 0,
                "net_credits": 0,
                "biggest_bet": 0,
                "biggest_win": 0,
            },
            "games_played": 0,
            "games_won": 0,
            "total_wagered": 0,
            "total_payout": 0,
            "net_game_profit": 0,
            "biggest_bet": 0,
            "biggest_win": 0,
        },
    }
    assert db.seen_uids == [DEFAULT_UID]


def test_get_my_stats_returns_populated_learning_and_game_stats(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
) -> None:
    client, _db = users_client(
        credits=200,
        extra_fields={
            "stats": {
                "flashcards": {
                    "answered": 4,
                    "correct": 2,
                    "partial": 1,
                    "incorrect": 1,
                    "total_score_sum": 295,
                    "credits_earned": 25,
                },
                "games": {
                    "ruleta": {
                        "rounds_played": 3,
                        "games_won": 1,
                        "total_wagered": 100,
                        "total_payout": 60,
                        "net_credits": -40,
                        "biggest_bet": 50,
                        "biggest_win": 40,
                    },
                    "slots": {
                        "rounds_played": 2,
                        "games_won": 1,
                        "total_wagered": 30,
                        "total_payout": 150,
                        "net_credits": 120,
                        "biggest_bet": 20,
                        "biggest_win": 150,
                    },
                    "blackjack": {
                        "rounds_played": 1,
                        "games_won": 0,
                        "total_wagered": 40,
                        "total_payout": 0,
                        "net_credits": -40,
                        "biggest_bet": 40,
                        "biggest_win": 0,
                    },
                },
            }
        },
    )

    response = client.get("/api/users/me/stats", headers=AUTH_HEADERS)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "flashcards": {
            "answered": 4,
            "correct": 2,
            "partial": 1,
            "incorrect": 1,
            "total_score_sum": 295,
            "credits_earned": 25,
            "average_score": 73.75,
            "accuracy_rate": 50.0,
        },
        "games": {
            "ruleta": {
                "rounds_played": 3,
                "games_won": 1,
                "total_wagered": 100,
                "total_payout": 60,
                "net_credits": -40,
                "biggest_bet": 50,
                "biggest_win": 40,
            },
            "slots": {
                "rounds_played": 2,
                "games_won": 1,
                "total_wagered": 30,
                "total_payout": 150,
                "net_credits": 120,
                "biggest_bet": 20,
                "biggest_win": 150,
            },
            "blackjack": {
                "rounds_played": 1,
                "games_won": 0,
                "total_wagered": 40,
                "total_payout": 0,
                "net_credits": -40,
                "biggest_bet": 40,
                "biggest_win": 0,
            },
            "games_played": 6,
            "games_won": 2,
            "total_wagered": 170,
            "total_payout": 210,
            "net_game_profit": 40,
            "biggest_bet": 50,
            "biggest_win": 150,
        },
    }


@pytest.mark.parametrize("authorization", INVALID_AUTH_HEADERS)
def test_get_my_stats_requires_bearer_token(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    verify_token: Mock,
    authorization: str | None,
) -> None:
    client, db = users_client()
    headers = {"Authorization": authorization} if authorization is not None else {}

    response = client.get("/api/users/me/stats", headers=headers)

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    verify_token.assert_not_called()
    assert db.seen_uids == []


def test_get_my_stats_rejects_unverified_user(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    verify_token: Mock,
) -> None:
    verify_token.return_value["email_verified"] = False
    client, db = users_client()

    response = client.get("/api/users/me/stats", headers=AUTH_HEADERS)

    assert response.status_code == 403
    assert db.seen_uids == []


@pytest.mark.parametrize("uid", UNSAFE_UIDS)
def test_get_my_stats_rejects_unsafe_uid(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    verify_token: Mock,
    uid: str,
) -> None:
    verify_token.return_value["uid"] = uid
    client, db = users_client()

    response = client.get("/api/users/me/stats", headers=AUTH_HEADERS)

    assert response.status_code == 401
    assert db.seen_uids == []


def test_get_my_stats_returns_503_when_missing_or_firestore_fails_or_uninitialized(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    missing_client, _ = users_client(exists=False)
    missing = missing_client.get("/api/users/me/stats", headers=AUTH_HEADERS)
    assert missing.status_code == 503
    assert missing.json() == {"detail": "User profile service unavailable"}

    err_client, _ = users_client(get_error=FirestorePermissionDenied("private detail"))
    err = err_client.get("/api/users/me/stats", headers=AUTH_HEADERS)
    assert err.status_code == 503
    assert err.json() == {"detail": "User profile service unavailable"}
    assert "private detail" not in err.text

    monkeypatch.setattr("src.services.auth_service.is_firebase_initialized", lambda: False)
    uninit_client, db = users_client()
    uninit = uninit_client.get("/api/users/me/stats", headers=AUTH_HEADERS)
    assert uninit.status_code == 503
    assert db.seen_uids == []


def test_get_my_stats_openapi_declares_bearer_authentication(client: TestClient) -> None:
    schema = client.get("/openapi.json").json()

    assert schema["paths"]["/api/users/me/stats"]["get"]["security"] == [{"HTTPBearer": []}]
