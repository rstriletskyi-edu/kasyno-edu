from collections.abc import Callable

from pydantic import ValidationError
import pytest

from src.configs.settings import Settings


def test_leaderboard_full_refresh_defaults_to_one_hour(make_settings: Callable[..., Settings]) -> None:
    # Live updates keep the leaderboard current; the full Firestore read is only a safety net.
    assert make_settings().leaderboard_cache_ttl_seconds == 3600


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
