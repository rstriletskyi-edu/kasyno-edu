import asyncio

from fastapi import APIRouter, Depends, Response

from src.dependencies import get_user_service, get_verified_user
from src.models.auth import AuthenticatedUser
from src.models.user import UserStatsResponse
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
