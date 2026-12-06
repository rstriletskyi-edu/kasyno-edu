from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field


class GameType(StrEnum):
    RULETA = "ruleta"
    SLOTS = "slots"
    BLACKJACK = "blackjack"


class FlashcardStatsResponse(BaseModel):
    answered: int = 0
    correct: int = 0
    partial: int = 0
    incorrect: int = 0
    total_score_sum: int = 0
    credits_earned: int = 0
    average_score: float = 0.0
    accuracy_rate: float = 0.0


class SingleGameStatsResponse(BaseModel):
    rounds_played: int = 0
    games_won: int = 0
    total_wagered: int = 0
    total_payout: int = 0
    net_credits: int = 0
    biggest_bet: int = 0
    biggest_win: int = 0


class GamesStatsResponse(BaseModel):
    ruleta: SingleGameStatsResponse = Field(default_factory=SingleGameStatsResponse)
    slots: SingleGameStatsResponse = Field(default_factory=SingleGameStatsResponse)
    blackjack: SingleGameStatsResponse = Field(default_factory=SingleGameStatsResponse)
    games_played: int = 0
    games_won: int = 0
    total_wagered: int = 0
    total_payout: int = 0
    net_game_profit: int = 0
    biggest_bet: int = 0
    biggest_win: int = 0


class UserStatsResponse(BaseModel):
    flashcards: FlashcardStatsResponse = Field(default_factory=FlashcardStatsResponse)
    games: GamesStatsResponse = Field(default_factory=GamesStatsResponse)


class TransactionItemResponse(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    id: str
    value: float
    reason: str
    timestamp: datetime


class TransactionHistoryResponse(BaseModel):
    items: list[TransactionItemResponse] = Field(default_factory=list)
    limit: int
    next_cursor: str | None = None
    has_more: bool = False
