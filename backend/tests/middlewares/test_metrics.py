from collections.abc import Callable

from fastapi.testclient import TestClient
from prometheus_client import REGISTRY

from tests.fakes.auth import AUTH_HEADERS


def requests_count(method: str, handler: str, status: str) -> float:
    value = REGISTRY.get_sample_value(
        "http_requests_total", {"method": method, "handler": handler, "status": status}
    )
    return value or 0.0


def duration_count(method: str, handler: str) -> float:
    value = REGISTRY.get_sample_value(
        "http_request_duration_seconds_count", {"method": method, "handler": handler}
    )
    return value or 0.0


def test_metrics_endpoint_is_served_at_the_root_in_prometheus_format(client: TestClient) -> None:
    response = client.get("/metrics")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert "# TYPE http_requests_total counter" in response.text
    assert "# TYPE http_request_duration_seconds histogram" in response.text
    assert "# TYPE http_requests_in_progress gauge" in response.text


def test_metrics_endpoint_is_not_under_the_api_prefix_nor_in_the_openapi_schema(
    client: TestClient,
) -> None:
    # nginx only proxies /api/ to the backend: /metrics must never be reachable from there.
    assert client.get("/api/metrics").status_code == 404
    assert "/metrics" not in client.get("/openapi.json").json()["paths"]


def test_requests_are_counted_by_route_template_and_grouped_status(
    client: TestClient, verify_token: object
) -> None:
    handler = "/api/auth/me"
    before_401 = requests_count("GET", handler, "4xx")
    before_duration = duration_count("GET", handler)

    assert client.get(handler).status_code == 401

    assert requests_count("GET", handler, "4xx") == before_401 + 1
    assert duration_count("GET", handler) == before_duration + 1


def test_path_parameters_do_not_create_new_label_values(
    client: TestClient, verify_token: object
) -> None:
    before = sum(
        requests_count("GET", "/api/leaderboards/{category}", status)
        for status in ("2xx", "4xx", "5xx")
    )

    client.get("/api/leaderboards/credits", headers=AUTH_HEADERS)
    client.get("/api/leaderboards/questions", headers=AUTH_HEADERS)

    after = sum(
        requests_count("GET", "/api/leaderboards/{category}", status)
        for status in ("2xx", "4xx", "5xx")
    )
    assert after == before + 2
    assert REGISTRY.get_sample_value(
        "http_requests_total",
        {"method": "GET", "handler": "/api/leaderboards/credits", "status": "2xx"},
    ) is None


def test_unknown_paths_and_methods_are_grouped(client: TestClient) -> None:
    before_path = requests_count("GET", "unmatched", "4xx")
    before_method = requests_count("OTHER", "unmatched", "4xx")

    client.get("/wp-admin/install.php")
    client.get("/.env")
    client.request("PROPFIND", "/anything")

    assert requests_count("GET", "unmatched", "4xx") == before_path + 2
    assert requests_count("OTHER", "unmatched", "4xx") == before_method + 1
    assert REGISTRY.get_sample_value(
        "http_requests_total", {"method": "GET", "handler": "/.env", "status": "4xx"}
    ) is None


def test_health_checks_and_scrapes_are_not_counted(client: TestClient) -> None:
    before_health = duration_count("GET", "/api/health")
    before_metrics = duration_count("GET", "unmatched")

    client.get("/api/health")
    client.get("/metrics")

    assert duration_count("GET", "/api/health") == before_health
    assert duration_count("GET", "unmatched") == before_metrics


def test_latency_buckets_go_up_to_ten_seconds(client: TestClient, verify_token: object) -> None:
    client.get("/api/auth/me")

    for bound in ("1.0", "2.0", "5.0", "10.0"):
        assert (
            REGISTRY.get_sample_value(
                "http_request_duration_seconds_bucket",
                {"method": "GET", "handler": "/api/auth/me", "le": bound},
            )
            is not None
        )


def test_rate_limited_requests_are_counted_but_scrapes_are_never_limited(
    make_client: Callable[..., TestClient], verify_token: object
) -> None:
    client = make_client(rate_limit_max=1, rate_limit_window=60)
    before_429 = requests_count("GET", "unmatched", "4xx")

    client.get("/api/auth/me")
    assert client.get("/api/auth/me").status_code == 429
    for _ in range(3):
        assert client.get("/metrics").status_code == 200

    # The rate limiter answers before routing, so the 429 has no route template.
    assert requests_count("GET", "unmatched", "4xx") == before_429 + 1
