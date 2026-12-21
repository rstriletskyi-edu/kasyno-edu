import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from src.configs.settings import get_settings
from src.middlewares.metrics import METRICS_PATH, PrometheusMiddleware, metrics_endpoint
from src.middlewares.security import RateLimiterMiddleware, SecurityHeadersMiddleware
from src.routes import auth, blackjack, flashcards, health, leaderboards, llm, ruleta, slots, users
from src.services.flashcard_service import FlashcardService
from src.services.games.blackjack_service import BlackjackSessionStore
from src.services.leaderboard_service import LeaderboardService
from src.services.llm.evaluation_service import EvaluationService
from src.services.firebase_service import get_firestore, init_firebase
from src.utils.exceptions import AppError

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    init_firebase(get_settings())
    yield


async def app_error_handler(_: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code, content={"detail": exc.detail}, headers=exc.headers
    )


def create_app(rate_limit_max: int = 100, rate_limit_window: int = 60) -> FastAPI:
    settings = get_settings()

    app = FastAPI(title=settings.app_name, lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        RateLimiterMiddleware, max_requests=rate_limit_max, window_seconds=rate_limit_window
    )
    # Added last, so it is the outermost middleware and also counts 429s from the rate limiter.
    # Health checks are left out: blackbox probes them every few seconds and would drown
    # out real traffic in the request and error-rate metrics.
    app.add_middleware(
        PrometheusMiddleware, excluded_paths=frozenset({f"{settings.api_prefix}/health"})
    )

    app.add_exception_handler(AppError, app_error_handler)

    # get_firestore is passed, not called: Firebase is initialized later, in lifespan.
    app.state.leaderboard_service = LeaderboardService(
        get_firestore, settings.leaderboard_cache_ttl_seconds
    )
    app.state.evaluation_service = EvaluationService(
        settings,
        FlashcardService(settings.questions_path),
        leaderboard=app.state.leaderboard_service,
    )
    app.state.blackjack_store = BlackjackSessionStore()
    # Root path, outside api_prefix: nginx only proxies /api/, so this stays internal.
    app.add_route(METRICS_PATH, metrics_endpoint, include_in_schema=False)
    app.include_router(health.router, prefix=settings.api_prefix)
    app.include_router(auth.router, prefix=settings.api_prefix)
    app.include_router(flashcards.router, prefix=settings.api_prefix)
    app.include_router(llm.router, prefix=settings.api_prefix)
    app.include_router(ruleta.router, prefix=settings.api_prefix)
    app.include_router(slots.router, prefix=settings.api_prefix)
    app.include_router(blackjack.router, prefix=settings.api_prefix)
    app.include_router(users.router, prefix=settings.api_prefix)
    app.include_router(leaderboards.router, prefix=settings.api_prefix)

    return app


app = create_app()
