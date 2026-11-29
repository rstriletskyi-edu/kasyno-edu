from collections.abc import Callable

from src.utils.exceptions import LlmNotConfiguredError

CreditsCalculator = Callable[[int], int]


def linear_credits(score: int) -> int:
    """Map a 0–100 score onto 0–10 credits."""
    clamped = max(0, min(100, score))
    return clamped * 10 // 100


_ENGINES: dict[str, CreditsCalculator] = {
    "linear": linear_credits,

    "linear_with_bonus": lambda score: (
        linear_credits(score)
        + max(0, min(100, score) - 90)
    ),

    "linear_perfect_bonus": lambda score: (
        linear_credits(score)
        + (5 if score >= 100 else 0)
    ),

    "linear_progressive_bonus": lambda score: (
        linear_credits(score)
        + (
            max(0, min(100, score) - 70) // 2
            + max(0, min(100, score) - 80)
            + 2 * max(0, min(100, score) - 90)
            + (5 if score == 100 else 0)
        )
    ),

    "linear_threshold_bonus": lambda score: (
        linear_credits(score)
        + (5 if score >= 95 else 3 if score >= 90 else 0)
    ),

    "linear_capped_bonus": lambda score: (
        linear_credits(score)
        + min(5, max(0, min(100, score) - 85))
    ),
}


def build_credits_calculator(engine: str = "linear") -> CreditsCalculator:
    """Return the credits engine selected by name.

    Register another callable in ``_ENGINES`` and set ``CREDITS_ENGINE`` to switch.
    """
    calculator = _ENGINES.get(engine.strip().lower())
    if calculator is None:
        raise LlmNotConfiguredError(f"Unsupported credits engine: {engine}")
    return calculator
