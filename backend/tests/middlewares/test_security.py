from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from starlette.applications import Starlette
from starlette.responses import PlainTextResponse
from starlette.routing import Route

from src.middlewares.security import RateLimiterMiddleware


def test_security_headers_are_present(client: TestClient) -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert response.headers.get("X-Frame-Options") == "DENY"
    assert response.headers.get("X-XSS-Protection") == "1; mode=block"
    assert response.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"


def test_rate_limiter_blocks_excessive_requests(
    make_client: Callable[..., TestClient],
) -> None:
    client = make_client(rate_limit_max=5, rate_limit_window=60)

    for _ in range(5):
        res = client.get("/api/auth/me")
        assert res.status_code in (401, 200)

    blocked_res = client.get("/api/auth/me")
    assert blocked_res.status_code == 429
    assert blocked_res.json() == {"detail": "Too many requests. Please try again later."}
    assert "Retry-After" in blocked_res.headers


def _limited_client(
    monkeypatch: pytest.MonkeyPatch, now: list[float], **kwargs: int
) -> tuple[TestClient, RateLimiterMiddleware]:
    """A tiny app behind the limiter, with a controllable clock."""
    monkeypatch.setattr("src.middlewares.security.time.time", lambda: now[0])
    app = Starlette(routes=[Route("/ping", lambda request: PlainTextResponse("ok"))])
    app.add_middleware(RateLimiterMiddleware, **kwargs)
    client = TestClient(app)
    # The middleware instance is built lazily on the first request.
    client.get("/health")
    stack = app.middleware_stack
    while not isinstance(stack, RateLimiterMiddleware):
        stack = stack.app
    return client, stack


def test_rate_limiter_prunes_stale_ip_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    client, limiter = _limited_client(monkeypatch, now, max_requests=5, window_seconds=60)

    # Many one-off client addresses (e.g. spoofed ones) that never send another request.
    for i in range(50):
        limiter.requests[f"203.0.113.{i}"] = [now[0]]

    now[0] += 61  # every timestamp is now older than the window
    assert client.get("/ping").status_code == 200

    assert list(limiter.requests) == ["testclient"]


def test_rate_limiter_keeps_active_ip_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    client, limiter = _limited_client(monkeypatch, now, max_requests=5, window_seconds=60)
    limiter.requests["198.51.100.7"] = [now[0] + 55]  # still inside the window after +61

    now[0] += 61
    client.get("/ping")

    assert "198.51.100.7" in limiter.requests


def test_rate_limiter_leaves_no_empty_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    client, limiter = _limited_client(monkeypatch, now, max_requests=5, window_seconds=60)

    client.get("/ping")
    now[0] += 61
    client.get("/ping")

    assert all(limiter.requests.values())


def test_cors_allows_frontend_origin(client: TestClient) -> None:
    response = client.options(
        "/api/health",
        headers={
            "Origin": "http://localhost:4200",
            "Access-Control-Request-Method": "GET",
        },
    )

    assert response.headers["access-control-allow-origin"] == "http://localhost:4200"
