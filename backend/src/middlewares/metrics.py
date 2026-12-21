"""Prometheus metrics for the backend.

`/metrics` is mounted at the app root, outside `settings.api_prefix`: nginx only forwards
`/api/` to the backend, so the endpoint is reachable by Prometheus on the internal Docker
network (`backend:8000/metrics`) but never from the internet.

The process/GC metrics (memory, CPU, start time) come from prometheus_client's default
registry; the HTTP metrics below are recorded by `PrometheusMiddleware`.
"""

import re
import time

from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest
from starlette.requests import Request
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

METRICS_PATH = "/metrics"
UNMATCHED_HANDLER = "unmatched"
OTHER_METHOD = "OTHER"
KNOWN_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"})

# Up to 10 s, so a p95 latency alert above 1-2 s (LLM grading) can actually fire.
LATENCY_BUCKETS = (0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 5.0, 10.0)

HTTP_REQUESTS = Counter(
    "http_requests_total",
    "HTTP requests handled by the backend.",
    ["method", "handler", "status"],
)
HTTP_REQUEST_DURATION = Histogram(
    "http_request_duration_seconds",
    "Time spent handling an HTTP request.",
    ["method", "handler"],
    buckets=LATENCY_BUCKETS,
)
HTTP_REQUESTS_IN_PROGRESS = Gauge(
    "http_requests_in_progress",
    "HTTP requests currently being handled.",
)


class PrometheusMiddleware:
    """Records request count, latency and in-flight requests per route.

    Labels use the route template (`/api/users/{uid}`), never the raw path, and unknown
    paths are grouped as `unmatched`, so scanners cannot create unbounded time series.
    Status codes are grouped (`2xx`, `4xx`, `5xx`).
    """

    def __init__(self, app: ASGIApp, excluded_paths: frozenset[str] = frozenset()) -> None:
        self.app = app
        self.excluded_paths = excluded_paths | {METRICS_PATH}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] in self.excluded_paths:
            await self.app(scope, receive, send)
            return

        status_code = 500  # an exception before the response starts ends up as a 500

        async def send_with_status(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
            await send(message)

        start = time.perf_counter()
        HTTP_REQUESTS_IN_PROGRESS.inc()
        try:
            await self.app(scope, receive, send_with_status)
        finally:
            HTTP_REQUESTS_IN_PROGRESS.dec()
            method = scope["method"] if scope["method"] in KNOWN_METHODS else OTHER_METHOD
            handler = _route_template(scope)
            HTTP_REQUEST_DURATION.labels(method, handler).observe(time.perf_counter() - start)
            HTTP_REQUESTS.labels(method, handler, f"{status_code // 100}xx").inc()


_PATH_PARAM = re.compile(r"{(\w+)(?::[^}]*)?}")


def _route_template(scope: Scope) -> str:
    """Full route template of the matched route, e.g. `/api/leaderboards/{category}`.

    FastAPI mounts included routers, so `route.path` lacks the router prefix (`/api`).
    The prefix is recovered from the request path: fill the route's parameters in, and
    whatever comes before that suffix in the request path is the prefix.
    """
    route_path = getattr(scope.get("route"), "path", None)
    if not isinstance(route_path, str):
        return UNMATCHED_HANDLER

    params = scope.get("path_params") or {}
    concrete = _PATH_PARAM.sub(lambda match: str(params.get(match.group(1), "")), route_path)
    request_path: str = scope["path"]
    if concrete and request_path.endswith(concrete):
        return request_path[: len(request_path) - len(concrete)] + route_path
    return route_path


async def metrics_endpoint(_: Request) -> Response:
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
