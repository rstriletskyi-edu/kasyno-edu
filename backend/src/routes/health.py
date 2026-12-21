from fastapi import APIRouter, Depends, status

from src.dependencies import get_health_service
from src.models.health import HealthResponse
from src.services.health_service import HealthService

router = APIRouter(prefix="/health", tags=["health"])


# HEAD as well as GET: uptime monitors (e.g. UptimeRobot's default) check with HEAD,
# and a GET-only route answers them with 405 Method Not Allowed.
@router.get("", response_model=HealthResponse, status_code=status.HTTP_200_OK)
@router.head("", status_code=status.HTTP_200_OK, include_in_schema=False)
async def get_health(service: HealthService = Depends(get_health_service)) -> HealthResponse:
    return await service.get_health()
