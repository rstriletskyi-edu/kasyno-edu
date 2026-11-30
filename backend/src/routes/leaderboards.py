from fastapi import APIRouter, Depends, Query, Response

from src.dependencies import get_leaderboard_service, get_verified_user
from src.models.auth import AuthenticatedUser
from src.models.leaderboard import LeaderboardCategory, LeaderboardResponse
from src.services.leaderboard_service import LeaderboardService

router = APIRouter(prefix="/leaderboards", tags=["leaderboards"])


@router.get(
    "/{category}",
    response_model=LeaderboardResponse,
    summary="Get the Credits or Questions leaderboard with the current player's rank",
    description=(
        "Returns the top players for the category and the verified caller's own rank, "
        "even outside the top entries. Data comes from an in-memory snapshot refreshed "
        "from Firestore at most once per LEADERBOARD_CACHE_TTL_SECONDS; see updated_at."
    ),
    responses={
        401: {"description": "Missing or invalid Firebase ID token"},
        403: {"description": "Email verification required"},
        422: {"description": "Unknown category or limit outside 1-100"},
        503: {"description": "Leaderboard could not be loaded from Firestore"},
    },
)
async def get_leaderboard(
    category: LeaderboardCategory,
    response: Response,
    limit: int = Query(default=10, ge=1, le=100),
    user: AuthenticatedUser = Depends(get_verified_user),
    service: LeaderboardService = Depends(get_leaderboard_service),
) -> LeaderboardResponse:
    response.headers["Cache-Control"] = "no-store"
    return await service.get_leaderboard(category, user.uid, limit)
