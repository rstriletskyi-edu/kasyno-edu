from collections.abc import Callable

from pydantic import ValidationError
import pytest

from src.configs.settings import Settings


def test_leaderboard_cache_ttl_defaults_to_five_minutes(make_settings: Callable[..., Settings]) -> None:
    assert make_settings().leaderboard_cache_ttl_seconds == 300


def test_leaderboard_cache_ttl_can_be_set_from_the_environment(
    make_settings: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LEADERBOARD_CACHE_TTL_SECONDS", "60")

    assert make_settings().leaderboard_cache_ttl_seconds == 60


@pytest.mark.parametrize("value", [0, -1, -300])
def test_leaderboard_cache_ttl_must_be_positive(
    make_settings: Callable[..., Settings],
    value: int,
) -> None:
    with pytest.raises(ValidationError):
        make_settings(leaderboard_cache_ttl_seconds=value)
