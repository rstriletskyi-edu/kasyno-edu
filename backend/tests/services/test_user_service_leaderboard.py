"""UserService pushes the committed value of every leaderboard field into the leaderboard.

Values are absolute (the new balance, not a delta), taken from the committed transaction,
and sent only after the Firestore write succeeded.
"""

import logging

from google.api_core.exceptions import Aborted, PermissionDenied
import pytest

from src.models.evaluation import Verdict
from src.models.user import GameType
from src.services.user_service import UserService
from src.utils.exceptions import (
    InsufficientCreditsError,
    ProfileAlreadyExistsError,
    ProfileUnavailableError,
)
from tests.fakes.auth import DEFAULT_UID, make_user
from tests.fakes.firestore import FakeFirestoreDB
from tests.fakes.leaderboard import RecordingLeaderboard


def build(**db_kwargs: object) -> tuple[UserService, FakeFirestoreDB, RecordingLeaderboard]:
    db = FakeFirestoreDB(**db_kwargs)  # type: ignore[arg-type]
    leaderboard = RecordingLeaderboard()
    return UserService(db, leaderboard=leaderboard), db, leaderboard  # type: ignore[arg-type]


# --- Games ---


@pytest.mark.parametrize("game", [None, GameType.RULETA, GameType.SLOTS, GameType.BLACKJACK])
def test_settle_game_wager_sends_the_new_balance(game: GameType | None) -> None:
    service, _db, leaderboard = build(credits=500)

    new_balance = service.settle_game_wager(
        make_user(), bet=20, payout=40, bet_reason="bet", win_reason="win", game=game
    )

    assert new_balance == 520
    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 520})]


def test_losing_round_sends_the_lower_balance() -> None:
    service, _db, leaderboard = build(credits=500)

    service.settle_game_wager(make_user(), bet=20, payout=0, bet_reason="bet", win_reason="win")

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 480})]


def test_blackjack_upfront_wager_sends_the_deducted_balance() -> None:
    service, _db, leaderboard = build(credits=500)

    service.deduct_game_wager(make_user(), 10, "Blackjack: zakład")

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 490})]


def test_blackjack_payout_sends_the_credited_balance() -> None:
    service, _db, leaderboard = build(credits=490)

    service.credit_game_payout(
        make_user(), 20, "Blackjack: wygrana", game=GameType.BLACKJACK, bet=10
    )

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 510})]


def test_full_blackjack_round_sends_both_balance_changes_in_order() -> None:
    service, _db, leaderboard = build(credits=500)

    service.deduct_game_wager(make_user(), 10, "Blackjack: zakład")
    service.credit_game_payout(make_user(), 20, "Blackjack: wygrana")

    assert leaderboard.updates == [
        (DEFAULT_UID, {"credits": 490}),
        (DEFAULT_UID, {"credits": 510}),
    ]


def test_record_game_result_does_not_touch_the_leaderboard() -> None:
    service, _db, leaderboard = build(credits=500)

    service.record_game_result(make_user(), game=GameType.BLACKJACK, bet=10, payout=0)

    assert leaderboard.updates == []


def test_retried_transaction_sends_only_the_committed_balance() -> None:
    def concurrent_deduction(attempt: int, state: dict[str, object]) -> None:
        if attempt == 1:
            state["credits"] = 450  # another request changed the balance before the retry

    service, _db, leaderboard = build(
        credits=500,
        commit_errors=[Aborted("concurrent write")],
        on_retry=concurrent_deduction,
    )

    service.settle_game_wager(make_user(), bet=20, payout=40, bet_reason="bet", win_reason="win")

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 470})]


# --- Generic credit changes ---


def test_add_credits_sends_the_new_balance() -> None:
    service, _db, leaderboard = build(credits=100)

    service.add_credits(make_user(), 25, "bonus")

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 125})]


def test_remove_credits_sends_the_new_balance() -> None:
    service, _db, leaderboard = build(credits=100)

    service.remove_credits(make_user(), 25, "korekta")

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 75})]


# --- Flashcards ---


def test_correct_flashcard_sends_new_balance_and_new_correct_count() -> None:
    service, _db, leaderboard = build(
        credits=100,
        extra_fields={"stats": {"flashcards": {"answered": 5, "correct": 3}}},
    )

    service.record_flashcard_evaluation(
        make_user(), verdict=Verdict.CORRECT, score=95, credits_received=8, reason="Ocena fiszki"
    )

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 108, "correct": 4})]


def test_flashcard_without_reward_still_sends_current_values() -> None:
    service, _db, leaderboard = build(
        credits=100,
        extra_fields={"stats": {"flashcards": {"answered": 5, "correct": 3}}},
    )

    service.record_flashcard_evaluation(
        make_user(), verdict=Verdict.INCORRECT, score=10, credits_received=0, reason="Ocena fiszki"
    )

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 100, "correct": 3})]


def test_first_flashcard_on_a_legacy_profile_sends_correct_one() -> None:
    service, _db, leaderboard = build(credits=0)

    service.record_flashcard_evaluation(
        make_user(), verdict=Verdict.CORRECT, score=90, credits_received=9, reason="Ocena fiszki"
    )

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 9, "correct": 1})]


# --- Profile ---


def test_register_user_adds_the_new_player_with_zero_credits_and_name() -> None:
    service, _db, leaderboard = build(exists=False)

    service.register_user(make_user(display_name="Learner"))

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 0, "display_name": "Learner"})]


def test_register_user_sends_the_chosen_username_not_the_token_name() -> None:
    service, _db, leaderboard = build(exists=False)

    service.register_user(make_user(display_name="Learner"), username="LuckyAce")

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 0, "display_name": "LuckyAce"})]


def test_register_user_without_a_token_name_adds_the_player_without_a_name() -> None:
    service, _db, leaderboard = build(exists=False)

    service.register_user(make_user(display_name=None))

    assert leaderboard.updates == [(DEFAULT_UID, {"credits": 0})]


def test_duplicate_registration_sends_nothing() -> None:
    service, _db, leaderboard = build(exists=True)

    with pytest.raises(ProfileAlreadyExistsError):
        service.register_user(make_user())

    assert leaderboard.updates == []


def test_display_name_backfill_sends_the_new_name() -> None:
    service, _db, leaderboard = build(credits=10)

    service.get_current_user(make_user(display_name="Learner"))

    assert leaderboard.updates == [(DEFAULT_UID, {"display_name": "Learner"})]


def test_existing_display_name_is_not_resent() -> None:
    service, _db, leaderboard = build(credits=10, extra_fields={"display_name": "Stored"})

    service.get_current_user(make_user(display_name="Learner"))

    assert leaderboard.updates == []


def test_failed_display_name_backfill_sends_nothing() -> None:
    service, _db, leaderboard = build(credits=10, update_error=PermissionDenied("denied"))

    service.get_current_user(make_user(display_name="Learner"))

    assert leaderboard.updates == []


# --- Failed writes never reach the leaderboard ---


def test_insufficient_credits_sends_nothing() -> None:
    service, _db, leaderboard = build(credits=5)

    with pytest.raises(InsufficientCreditsError):
        service.settle_game_wager(make_user(), bet=20, payout=0, bet_reason="bet", win_reason="win")

    assert leaderboard.updates == []


def test_missing_profile_sends_nothing() -> None:
    service, _db, leaderboard = build(exists=False)

    with pytest.raises(ProfileUnavailableError):
        service.settle_game_wager(make_user(), bet=20, payout=0, bet_reason="bet", win_reason="win")
    with pytest.raises(ProfileUnavailableError):
        service.record_flashcard_evaluation(
            make_user(), verdict=Verdict.CORRECT, score=90, credits_received=9, reason="x"
        )

    assert leaderboard.updates == []


def test_firestore_error_sends_nothing() -> None:
    service, _db, leaderboard = build(credits=500, get_error=PermissionDenied("denied"))

    with pytest.raises(ProfileUnavailableError):
        service.credit_game_payout(make_user(), 20, "win")
    with pytest.raises(ProfileUnavailableError):
        service.add_credits(make_user(), 5, "bonus")

    assert leaderboard.updates == []


# --- Robustness ---


def test_leaderboard_failure_does_not_undo_or_fail_the_committed_write(
    caplog: pytest.LogCaptureFixture,
) -> None:
    db = FakeFirestoreDB(credits=500)
    leaderboard = RecordingLeaderboard(error=RuntimeError("leaderboard bug"))
    service = UserService(db, leaderboard=leaderboard)  # type: ignore[arg-type]

    with caplog.at_level(logging.WARNING):
        new_balance = service.settle_game_wager(
            make_user(), bet=20, payout=40, bet_reason="bet", win_reason="win"
        )

    assert new_balance == 520
    assert db.state["credits"] == 520
    assert len(leaderboard.updates) == 1
    assert any(record.levelno >= logging.WARNING for record in caplog.records)


def test_user_service_works_without_a_leaderboard() -> None:
    db = FakeFirestoreDB(credits=500)
    service = UserService(db)  # type: ignore[arg-type]

    assert service.settle_game_wager(make_user(), bet=20, payout=0, bet_reason="b", win_reason="w") == 480
