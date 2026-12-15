from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

USERNAME_MIN_LENGTH = 3
USERNAME_MAX_LENGTH = 20

Username = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=USERNAME_MIN_LENGTH, max_length=USERNAME_MAX_LENGTH
    ),
]


class AuthenticatedUser(BaseModel):
    """Identity fields read exclusively from a verified Firebase ID token."""

    model_config = ConfigDict(strict=True, frozen=True)

    uid: str = Field(min_length=1, max_length=128)
    email: str | None = None
    email_verified: bool = False
    display_name: str | None = Field(default=None, validation_alias="name")


class RegisterRequest(BaseModel):
    """Optional body of POST /auth/register. The username is stored as users/{uid}.display_name."""

    username: Username | None = None


class UserProfile(BaseModel):
    created_at: datetime | None = None
    credits: int = 0


class CreditTransaction(BaseModel):
    value: float
    Reason: str
    timestamp: datetime


class CurrentUserResponse(BaseModel):
    uid: str
    email: str | None
    email_verified: bool
    display_name: str | None
    profile: UserProfile
