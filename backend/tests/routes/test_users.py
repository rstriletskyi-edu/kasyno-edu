from collections.abc import Callable
from datetime import datetime, timedelta, timezone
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


# --- GET /api/users/me/transactions ---


def _tx(offset_minutes: int, value: float, reason: str) -> dict[str, object]:
    base = datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc)
    return {
        "value": value,
        "Reason": reason,
        "timestamp": base + timedelta(minutes=offset_minutes),
    }


def test_get_my_transactions_returns_empty_history_with_no_store(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
) -> None:
    client, db = users_client(credits=0)

    response = client.get("/api/users/me/transactions", headers=AUTH_HEADERS)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "items": [],
        "limit": 20,
        "next_cursor": None,
        "has_more": False,
    }
    assert db.seen_uids == [DEFAULT_UID]


def test_get_my_transactions_orders_newest_first_and_ignores_uid_query_param(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
) -> None:
    client, db = users_client(
        credits=150,
        transactions=[
            ("tx-1", _tx(0, 100.0, "Ocena fiszki")),
            ("tx-3", _tx(20, 75.0, "Wygrana Blackjack")),
            ("tx-2", _tx(10, -25.0, "Zakład Blackjack")),
        ],
    )

    response = client.get("/api/users/me/transactions?uid=someone-else", headers=AUTH_HEADERS)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "items": [
            {
                "id": "tx-3",
                "value": 75.0,
                "reason": "Wygrana Blackjack",
                "timestamp": "2026-12-01T12:20:00Z",
            },
            {
                "id": "tx-2",
                "value": -25.0,
                "reason": "Zakład Blackjack",
                "timestamp": "2026-12-01T12:10:00Z",
            },
            {
                "id": "tx-1",
                "value": 100.0,
                "reason": "Ocena fiszki",
                "timestamp": "2026-12-01T12:00:00Z",
            },
        ],
        "limit": 20,
        "next_cursor": None,
        "has_more": False,
    }
    assert db.seen_uids == [DEFAULT_UID]


def test_get_my_transactions_paginates_across_multiple_pages(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
) -> None:
    client, _db = users_client(
        credits=200,
        transactions=[
            ("tx-1", _tx(1, 10.0, "Tx 1")),
            ("tx-2", _tx(2, -5.0, "Tx 2")),
            ("tx-3", _tx(3, 20.0, "Tx 3")),
            ("tx-4", _tx(4, -10.0, "Tx 4")),
            ("tx-5", _tx(5, 50.0, "Tx 5")),
        ],
    )

    page1 = client.get("/api/users/me/transactions?limit=2", headers=AUTH_HEADERS)
    assert page1.status_code == 200
    body1 = page1.json()
    assert [item["id"] for item in body1["items"]] == ["tx-5", "tx-4"]
    assert body1["limit"] == 2
    assert body1["has_more"] is True
    assert body1["next_cursor"] == "tx-4"

    page2 = client.get(
        f"/api/users/me/transactions?limit=2&cursor={body1['next_cursor']}",
        headers=AUTH_HEADERS,
    )
    assert page2.status_code == 200
    body2 = page2.json()
    assert [item["id"] for item in body2["items"]] == ["tx-3", "tx-2"]
    assert body2["has_more"] is True
    assert body2["next_cursor"] == "tx-2"

    page3 = client.get(
        f"/api/users/me/transactions?limit=2&cursor={body2['next_cursor']}",
        headers=AUTH_HEADERS,
    )
    assert page3.status_code == 200
    body3 = page3.json()
    assert [item["id"] for item in body3["items"]] == ["tx-1"]
    assert body3["has_more"] is False
    assert body3["next_cursor"] is None


@pytest.mark.parametrize("limit_value", ["0", "-1", "101", "abc"])
def test_get_my_transactions_rejects_invalid_limit(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    limit_value: str,
) -> None:
    client, db = users_client()

    response = client.get(f"/api/users/me/transactions?limit={limit_value}", headers=AUTH_HEADERS)

    assert response.status_code == 422
    assert db.seen_uids == []


@pytest.mark.parametrize("cursor_value", ["", "   ", "a/b", "..", "nonexistent-tx"])
def test_get_my_transactions_rejects_invalid_or_unknown_cursor(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    cursor_value: str,
) -> None:
    client, _db = users_client(
        transactions=[("tx-1", _tx(1, 10.0, "Tx 1"))],
    )

    response = client.get(
        "/api/users/me/transactions",
        params={"cursor": cursor_value},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 400
    assert response.json() == {"detail": "Invalid or unknown transaction cursor"}


@pytest.mark.parametrize("authorization", INVALID_AUTH_HEADERS)
def test_get_my_transactions_requires_bearer_token(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    verify_token: Mock,
    authorization: str | None,
) -> None:
    client, db = users_client()
    headers = {"Authorization": authorization} if authorization is not None else {}

    response = client.get("/api/users/me/transactions", headers=headers)

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    verify_token.assert_not_called()
    assert db.seen_uids == []


def test_get_my_transactions_rejects_unverified_user(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    verify_token: Mock,
) -> None:
    verify_token.return_value["email_verified"] = False
    client, db = users_client()

    response = client.get("/api/users/me/transactions", headers=AUTH_HEADERS)

    assert response.status_code == 403
    assert db.seen_uids == []


@pytest.mark.parametrize("uid", UNSAFE_UIDS)
def test_get_my_transactions_rejects_unsafe_uid(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    verify_token: Mock,
    uid: str,
) -> None:
    verify_token.return_value["uid"] = uid
    client, db = users_client()

    response = client.get("/api/users/me/transactions", headers=AUTH_HEADERS)

    assert response.status_code == 401
    assert db.seen_uids == []


def test_get_my_transactions_returns_503_when_missing_or_firestore_fails_or_uninitialized(
    users_client: Callable[..., tuple[TestClient, FakeFirestoreDB]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    missing_client, _ = users_client(exists=False)
    missing = missing_client.get("/api/users/me/transactions", headers=AUTH_HEADERS)
    assert missing.status_code == 503
    assert missing.json() == {"detail": "User profile service unavailable"}

    err_client, _ = users_client(get_error=FirestorePermissionDenied("private detail"))
    err = err_client.get("/api/users/me/transactions", headers=AUTH_HEADERS)
    assert err.status_code == 503
    assert err.json() == {"detail": "User profile service unavailable"}
    assert "private detail" not in err.text

    tx_err_client, _ = users_client(
        transactions_get_error=FirestorePermissionDenied("tx private detail")
    )
    tx_err = tx_err_client.get("/api/users/me/transactions", headers=AUTH_HEADERS)
    assert tx_err.status_code == 503
    assert tx_err.json() == {"detail": "User profile service unavailable"}
    assert "tx private detail" not in tx_err.text

    monkeypatch.setattr("src.services.auth_service.is_firebase_initialized", lambda: False)
    uninit_client, db = users_client()
    uninit = uninit_client.get("/api/users/me/transactions", headers=AUTH_HEADERS)
    assert uninit.status_code == 503
    assert db.seen_uids == []


def test_get_my_transactions_openapi_declares_bearer_authentication(client: TestClient) -> None:
    schema = client.get("/openapi.json").json()

    assert schema["paths"]["/api/users/me/transactions"]["get"]["security"] == [
        {"HTTPBearer": []}
    ]
