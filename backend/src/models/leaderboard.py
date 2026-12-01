from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel


class LeaderboardCategory(StrEnum):
    CREDITS = "credits"
    QUESTIONS = "questions"


class LeaderboardEntry(BaseModel):
    rank: int
    display_name: str
    value: int
    is_current_user: bool


class CurrentUserRank(BaseModel):
    rank: int
    display_name: str
    value: int
    total_players: int


class LeaderboardResponse(BaseModel):
    category: LeaderboardCategory
    entries: list[LeaderboardEntry]
    current_user: CurrentUserRank | None
    updated_at: datetime
