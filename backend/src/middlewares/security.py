import time
from collections.abc import Callable

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Enforces OWASP recommended security headers on all HTTP responses."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response


class RateLimiterMiddleware(BaseHTTPMiddleware):
    """In-memory sliding-window rate limiter protecting API endpoints from abuse and brute-force."""

    def __init__(self, app, max_requests: int = 100, window_seconds: int = 60) -> None:
        super().__init__(app)
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.requests: dict[str, list[float]] = {}
        self._last_purge = 0.0

    def _purge_stale(self, now: float) -> None:
        """Drop IPs with no request inside the window, at most once per window.

        Keys of clients that never come back (e.g. one-off or spoofed IPs) would otherwise
        stay in memory forever, because they are never looked up again.
        """
        if now - self._last_purge < self.window_seconds:
            return
        self._last_purge = now
        cutoff = now - self.window_seconds
        stale = [ip for ip, stamps in self.requests.items() if not stamps or stamps[-1] <= cutoff]
        for ip in stale:
            del self.requests[ip]

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        # Exempt CORS preflight and health checks
        if request.method == "OPTIONS" or request.url.path.endswith("/health"):
            return await call_next(request)

        client_ip = request.client.host if request.client else "unknown"
        now = time.time()

        self._purge_stale(now)
        cutoff = now - self.window_seconds
        timestamps = [ts for ts in self.requests.get(client_ip, ()) if ts > cutoff]

        if len(timestamps) >= self.max_requests:
            self.requests[client_ip] = timestamps
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests. Please try again later."},
                headers={"Retry-After": str(self.window_seconds)},
            )

        timestamps.append(now)
        self.requests[client_ip] = timestamps
        return await call_next(request)
