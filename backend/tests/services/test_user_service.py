from datetime import datetime, timedelta, timezone

from google.api_core.exceptions import Aborted, InvalidArgument, PermissionDenied, RetryError
from google.auth.exceptions import GoogleAuthError
from google.cloud.firestore import SERVER_TIMESTAMP
import pytest

from src.models.evaluation import Verdict
from src.models.user import GameType
from src.services.user_service import UserService
from src.utils.exceptions import (
    AuthenticationError,
    InsufficientCreditsError,
    InvalidTransactionCursorError,
    ProfileAlreadyExistsError,
    ProfileUnavailableError,
)
from tests.fakes.auth import DEFAULT_UID, make_user
from tests.fakes.firestore import FakeFirestoreDB


# --- add_credits & remove_credits ---


def test_add_credits_updates_balance_and_logs_transaction_atomically() -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]

    service.add_credits(make_user(), 25, "Ocena fiszki")

    assert db.seen_uids == [DEFAULT_UID]
    assert db.state["credits"] == 125.0
    assert len(db.transactions) == 1
    assert db.transactions[0].committed is True
    assert db.transactions[0].rolled_back is False
    assert db.user_doc.seen_transactions == [db.transactions[0]]
    assert db.state["transactions"] == [
        ("tx-1", {"value": 25.0, "Reason": "Ocena fiszki", "timestamp": SERVER_TIMESTAMP})
    ]


def test_remove_credits_subtracts_balance_and_logs_negative_transaction() -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]

    service.remove_credits(make_user(), 30, "Wykorzystanie gry")

    assert db.state["credits"] == 70.0
    assert db.transactions[0].committed is True
    assert db.state["transactions"] == [
        ("tx-1", {"value": -30.0, "Reason": "Wykorzystanie gry", "timestamp": SERVER_TIMESTAMP})
    ]


def test_sequential_add_and_remove_credits_accumulate_distinct_transactions() -> None:
    db = FakeFirestoreDB(credits=50)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    service.add_credits(user, 10.5, "Bonus 1")
    service.remove_credits(user, 5.5, "Opłata")
    service.add_credits(user, 20, "Bonus 2")

    assert db.state["credits"] == 75.0
    assert db.state["transactions"] == [
        ("tx-1", {"value": 10.5, "Reason": "Bonus 1", "timestamp": SERVER_TIMESTAMP}),
        ("tx-2", {"value": -5.5, "Reason": "Opłata", "timestamp": SERVER_TIMESTAMP}),
        ("tx-3", {"value": 20.0, "Reason": "Bonus 2", "timestamp": SERVER_TIMESTAMP}),
    ]


@pytest.mark.parametrize(
    "bad_amount",
    [0, -1, -0.5, True, False, float("nan"), float("inf"), float("-inf"), "10"],
)
def test_add_and_remove_credits_reject_invalid_amounts_before_firestore(
    bad_amount: object,
) -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    with pytest.raises(ValueError):
        service.add_credits(user, bad_amount, "Bad add")  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        service.remove_credits(user, bad_amount, "Bad remove")  # type: ignore[arg-type]

    assert db.seen_uids == []
    assert db.transactions == []


def test_add_and_remove_credits_raise_profile_unavailable_when_missing() -> None:
    db = FakeFirestoreDB(exists=False)
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(ProfileUnavailableError):
        service.add_credits(make_user(), 10, "Ocena fiszki")
    assert db.transactions[0].rolled_back is True

    with pytest.raises(ProfileUnavailableError):
        service.remove_credits(make_user(), 10, "Wykorzystanie gry")
    assert db.transactions[1].rolled_back is True
    assert db.state["transactions"] == []


@pytest.mark.parametrize(
    "error",
    [
        PermissionDenied("firestore permission denied"),
        RetryError("deadline exceeded", cause=RuntimeError("timeout")),
        GoogleAuthError("invalid service credentials"),
    ],
)
def test_add_and_remove_credits_map_firestore_errors_to_profile_unavailable(
    error: Exception,
) -> None:
    db = FakeFirestoreDB(credits=100, get_error=error)
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(ProfileUnavailableError):
        service.add_credits(make_user(), 10, "Ocena fiszki")
    assert db.transactions[0].rolled_back is True

    with pytest.raises(ProfileUnavailableError):
        service.remove_credits(make_user(), 10, "Wykorzystanie gry")
    assert db.transactions[1].rolled_back is True


@pytest.mark.parametrize("bad_uid", ["a/b", ".", ".."])
def test_credit_and_transaction_methods_reject_unsafe_uids(bad_uid: str) -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user(bad_uid)

    with pytest.raises(AuthenticationError):
        service.add_credits(user, 10, "reason")
    with pytest.raises(AuthenticationError):
        service.remove_credits(user, 10, "reason")
    with pytest.raises(AuthenticationError):
        service.get_credits(user)
    with pytest.raises(AuthenticationError):
        service.record_transaction(bad_uid, 10, "reason")
    with pytest.raises(AuthenticationError):
        service.settle_game_wager(user, 10, 0, "bet", "win")

    assert db.seen_uids == []


# --- get_credits & record_transaction ---


def test_get_credits_handles_existing_missing_and_default_profile() -> None:
    assert UserService(FakeFirestoreDB(credits=340)).get_credits(make_user()) == 340  # type: ignore[arg-type]
    assert UserService(FakeFirestoreDB(exists=False)).get_credits(make_user()) == 0  # type: ignore[arg-type]
    assert (
        UserService(FakeFirestoreDB(include_credits_field=False)).get_credits(make_user()) == 0  # type: ignore[arg-type]
    )


def test_record_transaction_writes_expected_schema() -> None:
    db = FakeFirestoreDB()
    service = UserService(db)  # type: ignore[arg-type]

    service.record_transaction(DEFAULT_UID, -12.5, "Manual adjustment")

    assert db.seen_uids == [DEFAULT_UID]
    assert db.state["direct_transactions"] == [
        ("tx-1", {"value": -12.5, "Reason": "Manual adjustment", "timestamp": SERVER_TIMESTAMP})
    ]


# --- get_current_user & register_user ---


def test_get_current_user_reads_profile_and_raises_when_missing() -> None:
    db = FakeFirestoreDB(credits=42)
    result = UserService(db).get_current_user(make_user())  # type: ignore[arg-type]

    assert result.uid == DEFAULT_UID
    assert result.profile.credits == 42

    missing_db = FakeFirestoreDB(exists=False)
    with pytest.raises(ProfileUnavailableError):
        UserService(missing_db).get_current_user(make_user())  # type: ignore[arg-type]


def test_register_user_creates_profile_once_and_rejects_duplicates() -> None:
    db = FakeFirestoreDB(exists=False)
    created = UserService(db).register_user(make_user())  # type: ignore[arg-type]

    assert created.uid == DEFAULT_UID
    assert created.profile.credits == 0
    assert db.user_doc.create_calls == [
        {"created_at": SERVER_TIMESTAMP, "credits": 0, "display_name": "Learner"}
    ]

    with pytest.raises(ProfileAlreadyExistsError):
        UserService(db).register_user(make_user())  # type: ignore[arg-type]

    no_name_db = FakeFirestoreDB(exists=False)
    UserService(no_name_db).register_user(make_user(display_name="   "))  # type: ignore[arg-type]
    assert no_name_db.user_doc.create_calls == [{"created_at": SERVER_TIMESTAMP, "credits": 0}]


def test_register_user_prefers_username_over_token_name() -> None:
    db = FakeFirestoreDB(exists=False)
    created = UserService(db).register_user(make_user(), username=" LuckyAce ")  # type: ignore[arg-type]

    assert created.display_name == "LuckyAce"
    assert db.user_doc.create_calls == [
        {"created_at": SERVER_TIMESTAMP, "credits": 0, "display_name": "LuckyAce"}
    ]


def test_get_current_user_display_name_backfill_behavior() -> None:
    # Missing display_name on Firestore doc -> backfilled from token.
    db_missing_name = FakeFirestoreDB(credits=10)
    result = UserService(db_missing_name).get_current_user(make_user(display_name="  Alice  "))  # type: ignore[arg-type]
    assert result.profile.credits == 10
    assert db_missing_name.user_doc.update_calls == [(({"display_name": "Alice"},), {})]
    assert db_missing_name.state["doc_data"]["display_name"] == "Alice"

    # Already present display_name -> never overwritten.
    db_with_name = FakeFirestoreDB(credits=10, extra_fields={"display_name": "StoredName"})
    stored = UserService(db_with_name).get_current_user(make_user(display_name="NewName"))  # type: ignore[arg-type]
    assert stored.display_name == "StoredName"
    assert db_with_name.user_doc.update_calls == []
    assert db_with_name.state["doc_data"]["display_name"] == "StoredName"

    # Backfill Firestore error -> logged and still returns profile.
    db_err = FakeFirestoreDB(credits=10, update_error=PermissionDenied("denied"))
    err_result = UserService(db_err).get_current_user(make_user(display_name="Alice"))  # type: ignore[arg-type]
    assert err_result.profile.credits == 10
    assert db_err.user_doc.update_calls == [(({"display_name": "Alice"},), {})]


# --- settle_game_wager ---


def test_settle_game_wager_unit_validation_guards() -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user("user-1")

    with pytest.raises(ValueError):
        service.settle_game_wager(user, 0, 0, "bet", "win")
    with pytest.raises(ValueError):
        service.settle_game_wager(user, True, 0, "bet", "win")  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        service.settle_game_wager(user, 10, -1, "bet", "win")
    with pytest.raises(ValueError):
        service.settle_game_wager(user, 10, False, "bet", "win")  # type: ignore[arg-type]

    db_missing = FakeFirestoreDB(credits=100, exists=False)
    with pytest.raises(ProfileUnavailableError):
        UserService(db_missing).settle_game_wager(user, 10, 0, "bet", "win")  # type: ignore[arg-type]

    with pytest.raises(InsufficientCreditsError):
        service.settle_game_wager(user, 200, 0, "bet", "win")


def test_settle_game_wager_winning_spin_logs_bet_and_win_and_returns_int_balance() -> None:
    db = FakeFirestoreDB(credits=500)
    service = UserService(db)  # type: ignore[arg-type]

    new_balance = service.settle_game_wager(
        make_user(), bet=25, payout=90, bet_reason="Ruleta: zakład", win_reason="Ruleta: wygrana"
    )

    assert new_balance == 565
    assert isinstance(db.state["credits"], int)
    assert db.state["credits"] == 565
    assert db.transactions[0].committed is True
    assert db.state["transactions"] == [
        ("tx-1", {"value": -25.0, "Reason": "Ruleta: zakład", "timestamp": SERVER_TIMESTAMP}),
        ("tx-2", {"value": 90.0, "Reason": "Ruleta: wygrana", "timestamp": SERVER_TIMESTAMP}),
    ]


def test_settle_game_wager_losing_spin_logs_only_bet() -> None:
    db = FakeFirestoreDB(credits=500)
    service = UserService(db)  # type: ignore[arg-type]

    new_balance = service.settle_game_wager(
        make_user(), bet=50, payout=0, bet_reason="Ruleta: zakład", win_reason="Ruleta: wygrana"
    )

    assert new_balance == 450
    assert db.state["credits"] == 450
    assert db.state["transactions"] == [
        ("tx-1", {"value": -50.0, "Reason": "Ruleta: zakład", "timestamp": SERVER_TIMESTAMP})
    ]


def test_settle_game_wager_exact_balance_and_break_even_edges() -> None:
    all_in_db = FakeFirestoreDB(credits=100)
    assert (
        UserService(all_in_db).settle_game_wager(  # type: ignore[arg-type]
            make_user(), bet=100, payout=0, bet_reason="bet", win_reason="win"
        )
        == 0
    )
    assert all_in_db.state["credits"] == 0

    even_db = FakeFirestoreDB(credits=100)
    assert (
        UserService(even_db).settle_game_wager(  # type: ignore[arg-type]
            make_user(), bet=40, payout=40, bet_reason="bet", win_reason="win"
        )
        == 100
    )
    assert even_db.state["credits"] == 100
    assert [doc["value"] for _id, doc in even_db.state["transactions"]] == [-40.0, 40.0]


def test_settle_game_wager_insufficient_credits_rolls_back_without_writes() -> None:
    db = FakeFirestoreDB(credits=49)
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(InsufficientCreditsError):
        service.settle_game_wager(
            make_user(), bet=50, payout=100, bet_reason="bet", win_reason="win"
        )

    assert db.state["credits"] == 49
    assert db.state["transactions"] == []
    assert db.transactions[0].committed is False
    assert db.transactions[0].rolled_back is True


def test_settle_game_wager_missing_profile_raises_503_and_rolls_back() -> None:
    db = FakeFirestoreDB(exists=False)
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(ProfileUnavailableError):
        service.settle_game_wager(
            make_user(), bet=10, payout=0, bet_reason="bet", win_reason="win"
        )

    assert db.state["transactions"] == []
    assert db.transactions[0].rolled_back is True


def test_settle_game_wager_retries_on_aborted_contention_without_duplicate_transactions() -> None:
    def concurrent_deduction(attempt: int, state: dict[str, object]) -> None:
        if attempt == 1:
            # Another concurrent request reduced credits from 500 -> 450 before retry.
            state["credits"] = 450

    db = FakeFirestoreDB(
        credits=500,
        commit_errors=[Aborted("concurrent write")],
        on_retry=concurrent_deduction,
    )
    service = UserService(db)  # type: ignore[arg-type]

    new_balance = service.settle_game_wager(
        make_user(), bet=20, payout=40, bet_reason="bet", win_reason="win"
    )

    assert db.transactions[0].attempts == 2
    assert db.transactions[0].committed is True
    assert new_balance == 470
    assert db.state["credits"] == 470
    # Only the committed attempt's two transaction docs exist, with fresh IDs.
    assert db.state["transactions"] == [
        ("tx-3", {"value": -20.0, "Reason": "bet", "timestamp": SERVER_TIMESTAMP}),
        ("tx-4", {"value": 40.0, "Reason": "win", "timestamp": SERVER_TIMESTAMP}),
    ]


def test_settle_game_wager_aborted_retry_prevents_double_spend() -> None:
    def concurrent_spend(attempt: int, state: dict[str, object]) -> None:
        if attempt == 1:
            # Concurrent spin spent 50 of 100 credits, leaving 50 < bet (80).
            state["credits"] = 50

    db = FakeFirestoreDB(
        credits=100,
        commit_errors=[Aborted("concurrent write")],
        on_retry=concurrent_spend,
    )
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(InsufficientCreditsError):
        service.settle_game_wager(
            make_user(), bet=80, payout=160, bet_reason="bet", win_reason="win"
        )

    assert db.transactions[0].attempts == 2
    assert db.transactions[0].committed is False
    assert db.transactions[0].rolled_back is True
    assert db.state["credits"] == 50
    assert db.state["transactions"] == []


@pytest.mark.parametrize(
    "error",
    [
        PermissionDenied("firestore permission denied"),
        RetryError("deadline exceeded", cause=RuntimeError("timeout")),
        GoogleAuthError("invalid service credentials"),
    ],
)
def test_settle_game_wager_maps_firestore_errors_to_profile_unavailable(
    error: Exception,
) -> None:
    db = FakeFirestoreDB(credits=500, get_error=error)
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(ProfileUnavailableError):
        service.settle_game_wager(
            make_user(), bet=10, payout=0, bet_reason="bet", win_reason="win"
        )

    assert db.transactions[0].rolled_back is True


# --- deduct_game_wager & credit_game_payout ---


def test_deduct_game_wager_debits_balance_and_prevents_overdraft() -> None:
    db = FakeFirestoreDB(credits=200)
    service = UserService(db)  # type: ignore[arg-type]

    new_balance = service.deduct_game_wager(make_user(), 50, "Blackjack: zakład")

    assert new_balance == 150
    assert db.state["credits"] == 150
    assert db.state["transactions"] == [
        ("tx-1", {"value": -50.0, "Reason": "Blackjack: zakład", "timestamp": SERVER_TIMESTAMP})
    ]

    with pytest.raises(InsufficientCreditsError):
        service.deduct_game_wager(make_user(), 151, "Blackjack: zakład")
    assert db.state["credits"] == 150
    assert len(db.state["transactions"]) == 1


def test_credit_game_payout_increments_balance_and_logs_transaction() -> None:
    db = FakeFirestoreDB(credits=150)
    service = UserService(db)  # type: ignore[arg-type]

    new_balance = service.credit_game_payout(make_user(), 100, "Blackjack: wygrana")

    assert new_balance == 250
    assert isinstance(db.state["credits"], int)
    assert db.state["credits"] == 250
    assert db.transactions[0].committed is True
    assert db.state["transactions"] == [
        ("tx-1", {"value": 100.0, "Reason": "Blackjack: wygrana", "timestamp": SERVER_TIMESTAMP})
    ]


def test_credit_game_payout_validates_inputs_handles_errors_and_retries_aborted() -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]

    for bad_amount in (0, -10, True, False, 10.5):
        with pytest.raises(ValueError):
            service.credit_game_payout(make_user(), bad_amount, "win")  # type: ignore[arg-type]
    with pytest.raises(AuthenticationError):
        service.credit_game_payout(make_user("a/b"), 10, "win")

    missing_db = FakeFirestoreDB(exists=False)
    with pytest.raises(ProfileUnavailableError):
        UserService(missing_db).credit_game_payout(make_user(), 10, "win")  # type: ignore[arg-type]

    err_db = FakeFirestoreDB(credits=100, get_error=PermissionDenied("denied"))
    with pytest.raises(ProfileUnavailableError):
        UserService(err_db).credit_game_payout(make_user(), 10, "win")  # type: ignore[arg-type]
    assert err_db.transactions[0].rolled_back is True

    def concurrent_credit(attempt: int, state: dict[str, object]) -> None:
        if attempt == 1:
            state["credits"] = 200

    retry_db = FakeFirestoreDB(
        credits=100,
        commit_errors=[Aborted("concurrent write")],
        on_retry=concurrent_credit,
    )
    new_balance = UserService(retry_db).credit_game_payout(make_user(), 50, "win")  # type: ignore[arg-type]
    assert retry_db.transactions[0].attempts == 2
    assert new_balance == 250
    assert retry_db.state["transactions"] == [
        ("tx-2", {"value": 50.0, "Reason": "win", "timestamp": SERVER_TIMESTAMP})
    ]


# --- user statistics tracking & retrieval ---


def test_record_flashcard_evaluation_updates_verdicts_scores_credits_and_retries() -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    service.record_flashcard_evaluation(
        user, verdict=Verdict.CORRECT, score=100, credits_received=10, reason="Ocena fiszki"
    )
    service.record_flashcard_evaluation(
        user, verdict=Verdict.PARTIAL, score=65, credits_received=5, reason="Ocena fiszki"
    )
    service.record_flashcard_evaluation(
        user, verdict=Verdict.INCORRECT, score=0, credits_received=0, reason="Ocena fiszki"
    )

    assert db.state["credits"] == 115.0
    assert db.state["doc_data"]["stats"]["flashcards"] == {
        "answered": 3,
        "correct": 1,
        "partial": 1,
        "incorrect": 1,
        "total_score_sum": 165,
        "credits_earned": 15,
    }
    assert len(db.state["transactions"]) == 2

    def concurrent_eval(attempt: int, state: dict[str, object]) -> None:
        if attempt == 1:
            state["credits"] = 200
            state["doc_data"]["stats"] = {
                "flashcards": {
                    "answered": 1,
                    "correct": 1,
                    "partial": 0,
                    "incorrect": 0,
                    "total_score_sum": 90,
                    "credits_earned": 9,
                }
            }

    retry_db = FakeFirestoreDB(
        credits=100,
        commit_errors=[Aborted("concurrent write")],
        on_retry=concurrent_eval,
    )
    UserService(retry_db).record_flashcard_evaluation(  # type: ignore[arg-type]
        user, verdict=Verdict.PARTIAL, score=70, credits_received=7, reason="Ocena fiszki"
    )
    assert retry_db.transactions[0].attempts == 2
    assert retry_db.state["credits"] == 207.0
    assert retry_db.state["doc_data"]["stats"]["flashcards"] == {
        "answered": 2,
        "correct": 1,
        "partial": 1,
        "incorrect": 0,
        "total_score_sum": 160,
        "credits_earned": 16,
    }


def test_record_flashcard_evaluation_validation_and_errors() -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    with pytest.raises(ValueError):
        service.record_flashcard_evaluation(
            user, verdict="correct", score=100, credits_received=10, reason="x"  # type: ignore[arg-type]
        )
    with pytest.raises(ValueError):
        service.record_flashcard_evaluation(
            user, verdict=Verdict.CORRECT, score=-1, credits_received=0, reason="x"
        )
    with pytest.raises(ValueError):
        service.record_flashcard_evaluation(
            user, verdict=Verdict.CORRECT, score=101, credits_received=0, reason="x"
        )
    with pytest.raises(ValueError):
        service.record_flashcard_evaluation(
            user, verdict=Verdict.CORRECT, score=True, credits_received=0, reason="x"  # type: ignore[arg-type]
        )
    with pytest.raises(ValueError):
        service.record_flashcard_evaluation(
            user, verdict=Verdict.CORRECT, score=50, credits_received=-1, reason="x"
        )
    with pytest.raises(AuthenticationError):
        service.record_flashcard_evaluation(
            make_user("a/b"), verdict=Verdict.CORRECT, score=50, credits_received=0, reason="x"
        )

    missing_db = FakeFirestoreDB(exists=False)
    with pytest.raises(ProfileUnavailableError):
        UserService(missing_db).record_flashcard_evaluation(  # type: ignore[arg-type]
            user, verdict=Verdict.INCORRECT, score=0, credits_received=0, reason="x"
        )

    err_db = FakeFirestoreDB(get_error=PermissionDenied("denied"))
    with pytest.raises(ProfileUnavailableError):
        UserService(err_db).record_flashcard_evaluation(  # type: ignore[arg-type]
            user, verdict=Verdict.INCORRECT, score=0, credits_received=0, reason="x"
        )


def test_game_stats_recording_per_game_rules_and_retries() -> None:
    db = FakeFirestoreDB(credits=1000)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    # Ruleta: biggest_win = net profit (payout - bet)
    service.settle_game_wager(user, 20, 70, "bet", "win", game=GameType.RULETA)
    service.settle_game_wager(user, 100, 0, "bet", "win", game=GameType.RULETA)

    # Slots: biggest_win = gross payout (payout)
    service.settle_game_wager(user, 10, 500, "bet", "win", game=GameType.SLOTS)
    service.settle_game_wager(user, 25, 0, "bet", "win", game=GameType.SLOTS)

    # Blackjack: push is NOT a win and does NOT bump biggest_win; forfeit records loss
    service.credit_game_payout(user, 30, "push", game=GameType.BLACKJACK, bet=30)
    service.record_game_result(user, game=GameType.BLACKJACK, bet=50, payout=0)
    service.credit_game_payout(user, 100, "win", game=GameType.BLACKJACK, bet=40)

    games = db.state["doc_data"]["stats"]["games"]
    assert games["ruleta"] == {
        "rounds_played": 2,
        "games_won": 1,
        "total_wagered": 120,
        "total_payout": 70,
        "net_credits": -50,
        "biggest_bet": 100,
        "biggest_win": 50,
    }
    assert games["slots"] == {
        "rounds_played": 2,
        "games_won": 1,
        "total_wagered": 35,
        "total_payout": 500,
        "net_credits": 465,
        "biggest_bet": 25,
        "biggest_win": 500,
    }
    assert games["blackjack"] == {
        "rounds_played": 3,
        "games_won": 1,
        "total_wagered": 120,
        "total_payout": 130,
        "net_credits": 10,
        "biggest_bet": 50,
        "biggest_win": 60,
    }

    def concurrent_result(attempt: int, state: dict[str, object]) -> None:
        if attempt == 1:
            state["doc_data"]["stats"] = {
                "games": {
                    "blackjack": {
                        "rounds_played": 1,
                        "games_won": 0,
                        "total_wagered": 10,
                        "total_payout": 0,
                        "net_credits": -10,
                        "biggest_bet": 10,
                        "biggest_win": 0,
                    }
                }
            }

    retry_db = FakeFirestoreDB(
        credits=500,
        commit_errors=[Aborted("concurrent write")],
        on_retry=concurrent_result,
    )
    UserService(retry_db).record_game_result(user, game=GameType.BLACKJACK, bet=20, payout=0)  # type: ignore[arg-type]
    assert retry_db.transactions[0].attempts == 2
    assert retry_db.state["doc_data"]["stats"]["games"]["blackjack"] == {
        "rounds_played": 2,
        "games_won": 0,
        "total_wagered": 30,
        "total_payout": 0,
        "net_credits": -30,
        "biggest_bet": 20,
        "biggest_win": 0,
    }


def test_get_user_stats_defaults_legacy_docs_and_aggregates_populated_stats() -> None:
    legacy_db = FakeFirestoreDB(credits=10)
    legacy_stats = UserService(legacy_db).get_user_stats(make_user())  # type: ignore[arg-type]
    assert legacy_stats.model_dump() == {
        "flashcards": {
            "answered": 0,
            "correct": 0,
            "partial": 0,
            "incorrect": 0,
            "total_score_sum": 0,
            "credits_earned": 0,
            "average_score": 0.0,
            "accuracy_rate": 0.0,
        },
        "games": {
            "ruleta": {
                "rounds_played": 0,
                "games_won": 0,
                "total_wagered": 0,
                "total_payout": 0,
                "net_credits": 0,
                "biggest_bet": 0,
                "biggest_win": 0,
            },
            "slots": {
                "rounds_played": 0,
                "games_won": 0,
                "total_wagered": 0,
                "total_payout": 0,
                "net_credits": 0,
                "biggest_bet": 0,
                "biggest_win": 0,
            },
            "blackjack": {
                "rounds_played": 0,
                "games_won": 0,
                "total_wagered": 0,
                "total_payout": 0,
                "net_credits": 0,
                "biggest_bet": 0,
                "biggest_win": 0,
            },
            "games_played": 0,
            "games_won": 0,
            "total_wagered": 0,
            "total_payout": 0,
            "net_game_profit": 0,
            "biggest_bet": 0,
            "biggest_win": 0,
        },
    }

    db = FakeFirestoreDB(credits=1000)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()
    service.record_flashcard_evaluation(
        user, verdict=Verdict.CORRECT, score=100, credits_received=10, reason="Ocena fiszki"
    )
    service.record_flashcard_evaluation(
        user, verdict=Verdict.PARTIAL, score=75, credits_received=7, reason="Ocena fiszki"
    )
    service.record_flashcard_evaluation(
        user, verdict=Verdict.INCORRECT, score=0, credits_received=0, reason="Ocena fiszki"
    )
    service.settle_game_wager(user, 50, 0, "bet", "win", game=GameType.RULETA)
    service.settle_game_wager(user, 10, 500, "bet", "win", game=GameType.SLOTS)
    service.settle_game_wager(user, 20, 50, "bet", "win", game=GameType.BLACKJACK)

    stats = service.get_user_stats(user)
    assert stats.flashcards.answered == 3
    assert stats.flashcards.average_score == 58.33
    assert stats.flashcards.accuracy_rate == 33.33
    assert stats.flashcards.credits_earned == 17
    assert stats.games.ruleta.net_credits == -50
    assert stats.games.slots.biggest_win == 500
    assert stats.games.blackjack.biggest_win == 30
    assert stats.games.games_played == 3
    assert stats.games.games_won == 2
    assert stats.games.total_wagered == 80
    assert stats.games.total_payout == 550
    assert stats.games.net_game_profit == 470
    assert stats.games.biggest_bet == 50
    assert stats.games.biggest_win == 500

    with pytest.raises(AuthenticationError):
        service.get_user_stats(make_user("a/b"))
    with pytest.raises(ProfileUnavailableError):
        UserService(FakeFirestoreDB(exists=False)).get_user_stats(user)  # type: ignore[arg-type]
    with pytest.raises(ProfileUnavailableError):
        UserService(FakeFirestoreDB(get_error=PermissionDenied("denied"))).get_user_stats(user)  # type: ignore[arg-type]


# --- get_transactions ---


def _tx(offset_minutes: int, value: float, reason: str) -> dict[str, object]:
    base = datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc)
    return {
        "value": value,
        "Reason": reason,
        "timestamp": base + timedelta(minutes=offset_minutes),
    }


def test_get_transactions_returns_newest_first_and_maps_reason_field() -> None:
    db = FakeFirestoreDB(
        credits=150,
        transactions=[
            ("tx-1", _tx(0, 100.0, "Ocena fiszki")),
            ("tx-3", _tx(20, 75.0, "Wygrana Ruleta")),
            ("tx-2", _tx(10, -25.0, "Zakład Ruleta")),
        ],
    )
    service = UserService(db)  # type: ignore[arg-type]

    page = service.get_transactions(make_user())

    assert db.seen_uids == [DEFAULT_UID]
    assert page.limit == 20
    assert page.has_more is False
    assert page.next_cursor is None
    assert [item.id for item in page.items] == ["tx-3", "tx-2", "tx-1"]
    assert [(item.value, item.reason) for item in page.items] == [
        (75.0, "Wygrana Ruleta"),
        (-25.0, "Zakład Ruleta"),
        (100.0, "Ocena fiszki"),
    ]
    assert page.items[0].timestamp == datetime(2026, 12, 1, 12, 20, 0, tzinfo=timezone.utc)


def test_get_transactions_returns_empty_history_for_user_without_transactions() -> None:
    db = FakeFirestoreDB(credits=0)
    service = UserService(db)  # type: ignore[arg-type]

    page = service.get_transactions(make_user())

    assert page.model_dump() == {
        "items": [],
        "limit": 20,
        "next_cursor": None,
        "has_more": False,
    }


def test_get_transactions_paginates_across_pages_and_stays_stable_when_new_tx_arrives() -> None:
    db = FakeFirestoreDB(
        credits=200,
        transactions=[
            ("tx-1", _tx(1, 10.0, "Tx 1")),
            ("tx-2", _tx(2, -5.0, "Tx 2")),
            ("tx-3", _tx(3, 20.0, "Tx 3")),
            ("tx-4", _tx(4, -10.0, "Tx 4")),
            ("tx-5", _tx(5, 50.0, "Tx 5")),
        ],
    )
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    page1 = service.get_transactions(user, limit=2)
    assert [item.id for item in page1.items] == ["tx-5", "tx-4"]
    assert page1.limit == 2
    assert page1.has_more is True
    assert page1.next_cursor == "tx-4"

    # Simulate a new transaction written while the client advances to page 2.
    db.state["transactions"].append(("tx-6", _tx(6, 99.0, "Tx 6")))

    page2 = service.get_transactions(user, limit=2, cursor=page1.next_cursor)
    assert [item.id for item in page2.items] == ["tx-3", "tx-2"]
    assert page2.has_more is True
    assert page2.next_cursor == "tx-2"

    page3 = service.get_transactions(user, limit=2, cursor=page2.next_cursor)
    assert [item.id for item in page3.items] == ["tx-1"]
    assert page3.has_more is False
    assert page3.next_cursor is None


def test_get_transactions_handles_exact_page_size_boundary_without_extra_page() -> None:
    db = FakeFirestoreDB(
        credits=100,
        transactions=[
            ("tx-1", _tx(1, 10.0, "Tx 1")),
            ("tx-2", _tx(2, 20.0, "Tx 2")),
            ("tx-3", _tx(3, 30.0, "Tx 3")),
            ("tx-4", _tx(4, 40.0, "Tx 4")),
        ],
    )
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    page1 = service.get_transactions(user, limit=2)
    assert [item.id for item in page1.items] == ["tx-4", "tx-3"]
    assert page1.has_more is True
    assert page1.next_cursor == "tx-3"

    page2 = service.get_transactions(user, limit=2, cursor=page1.next_cursor)
    assert [item.id for item in page2.items] == ["tx-2", "tx-1"]
    assert page2.has_more is False
    assert page2.next_cursor is None


@pytest.mark.parametrize("bad_limit", [0, -1, 101, True])
def test_get_transactions_rejects_invalid_limit(bad_limit: object) -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(ValueError):
        service.get_transactions(make_user(), limit=bad_limit)  # type: ignore[arg-type]
    assert db.seen_uids == []


@pytest.mark.parametrize("bad_uid", ["a/b", ".", ".."])
def test_get_transactions_rejects_unsafe_uid(bad_uid: str) -> None:
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(AuthenticationError):
        service.get_transactions(make_user(bad_uid))
    assert db.seen_uids == []


@pytest.mark.parametrize(
    "bad_cursor",
    ["", "   ", " tx-1", "a/b", ".", "..", "unknown-tx-id"],
)
def test_get_transactions_rejects_invalid_or_unknown_cursor(bad_cursor: str) -> None:
    db = FakeFirestoreDB(
        credits=100,
        transactions=[("tx-1", _tx(1, 10.0, "Tx 1"))],
    )
    service = UserService(db)  # type: ignore[arg-type]

    with pytest.raises(InvalidTransactionCursorError):
        service.get_transactions(make_user(), cursor=bad_cursor)


def test_get_transactions_rejects_cursor_missing_timestamp_or_invalid_argument() -> None:
    missing_ts_db = FakeFirestoreDB(
        credits=100,
        transactions=[("tx-bad", {"value": 10.0, "Reason": "No timestamp"})],
    )
    with pytest.raises(InvalidTransactionCursorError):
        UserService(missing_ts_db).get_transactions(make_user(), cursor="tx-bad")  # type: ignore[arg-type]

    invalid_arg_db = FakeFirestoreDB(
        credits=100,
        transactions=[("tx-1", _tx(1, 10.0, "Tx 1"))],
        transactions_get_error=InvalidArgument("bad cursor"),
    )
    with pytest.raises(InvalidTransactionCursorError):
        UserService(invalid_arg_db).get_transactions(make_user(), cursor="tx-1")  # type: ignore[arg-type]


def test_get_transactions_maps_missing_profile_and_firestore_errors() -> None:
    user = make_user()
    with pytest.raises(ProfileUnavailableError):
        UserService(FakeFirestoreDB(exists=False)).get_transactions(user)  # type: ignore[arg-type]
    with pytest.raises(ProfileUnavailableError):
        UserService(FakeFirestoreDB(get_error=PermissionDenied("denied"))).get_transactions(user)  # type: ignore[arg-type]
    with pytest.raises(ProfileUnavailableError):
        UserService(
            FakeFirestoreDB(transactions_get_error=RetryError("timeout", cause=RuntimeError("boom")))
        ).get_transactions(user)  # type: ignore[arg-type]
    with pytest.raises(ProfileUnavailableError):
        UserService(
            FakeFirestoreDB(
                transactions=[
                    ("tx-nan", _tx(1, float("nan"), "Corrupt")),
                ]
            )
        ).get_transactions(user)  # type: ignore[arg-type]
