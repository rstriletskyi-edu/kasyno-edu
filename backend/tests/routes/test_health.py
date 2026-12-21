from unittest.mock import Mock

from fastapi.testclient import TestClient


def test_health_returns_ok(client: TestClient) -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_health_stays_public(client: TestClient, verify_token: Mock) -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
    verify_token.assert_not_called()


def test_health_answers_head_requests_from_uptime_monitors(client: TestClient) -> None:
    # UptimeRobot checks with HEAD by default; a GET-only route returned 405 and the
    # monitor reported the site as down.
    response = client.head("/api/health")

    assert response.status_code == 200
    assert response.content == b""


def test_health_still_rejects_other_methods(client: TestClient) -> None:
    assert client.post("/api/health").status_code == 405
