import asyncio

from fastapi import APIRouter, Depends, Query, Response

from src.dependencies import get_user_service, get_verified_user
from src.models.auth import AuthenticatedUser
from src.models.user import TransactionHistoryResponse, UserStatsResponse
from src.services.user_service import UserService

router = APIRouter(prefix="/users", tags=["users"])


@router.get(
    "/me/stats",
    response_model=UserStatsResponse,
    summary="Get the verified current user's learning and minigame statistics",
    description=(
        "Returns server-authoritative flashcard learning and minigame statistics from "
        "users/{verified UID}, defaulting missing counters to zero."
    ),
    responses={
        401: {"description": "Missing or invalid Firebase ID token"},
        403: {"description": "Email verification required"},
        503: {"description": "Profile missing, or Firebase Authentication or Firestore unavailable"},
    },
)
async def get_my_stats(
    response: Response,
    user: AuthenticatedUser = Depends(get_verified_user),
    service: UserService = Depends(get_user_service),
) -> UserStatsResponse:
    response.headers["Cache-Control"] = "no-store"
    return await asyncio.to_thread(service.get_user_stats, user)


@router.get(
    "/me/transactions",
    response_model=TransactionHistoryResponse,
    summary="Get the verified current user's paginated credit transaction history",
    description=(
        "Returns cursor-paginated credit transactions from users/{verified UID}/transactions "
        "ordered newest-first."
    ),
    responses={
        400: {"description": "Invalid or unknown pagination cursor"},
        401: {"description": "Missing or invalid Firebase ID token"},
        403: {"description": "Email verification required"},
        422: {"description": "Invalid query parameter (e.g., limit out of range 1..100)"},
        503: {"description": "Profile missing, or Firebase Authentication or Firestore unavailable"},
    },
)
async def get_my_transactions(
    response: Response,
    limit: int = Query(default=20, ge=1, le=100),
    cursor: str | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_verified_user),
    service: UserService = Depends(get_user_service),
) -> TransactionHistoryResponse:
    response.headers["Cache-Control"] = "no-store"
    return await asyncio.to_thread(
        service.get_transactions,
        user,
        limit=limit,
        cursor=cursor,
    )
