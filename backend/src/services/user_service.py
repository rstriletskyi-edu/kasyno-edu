import logging
import math
from numbers import Real

from google.api_core.exceptions import AlreadyExists, GoogleAPICallError, InvalidArgument, RetryError
from google.auth.exceptions import GoogleAuthError
from google.cloud import firestore
from google.cloud.firestore import Client, SERVER_TIMESTAMP
from pydantic import ValidationError

from src.models.auth import AuthenticatedUser, CreditTransaction, CurrentUserResponse, UserProfile
from src.models.evaluation import Verdict
from src.models.user import (
    FlashcardStatsResponse,
    GameType,
    GamesStatsResponse,
    SingleGameStatsResponse,
    TransactionHistoryResponse,
    TransactionItemResponse,
    UserStatsResponse,
)
from src.services.leaderboard_service import LeaderboardService
from src.utils.exceptions import (
    AuthenticationError,
    InsufficientCreditsError,
    InvalidTransactionCursorError,
    ProfileAlreadyExistsError,
    ProfileUnavailableError,
)

logger = logging.getLogger(__name__)


class UserService:
    def __init__(self, db: Client, leaderboard: LeaderboardService | None = None) -> None:
        self._db = db
        self._leaderboard = leaderboard

    def _publish_to_leaderboard(
        self,
        uid: str,
        *,
        credits: float | None = None,
        correct: int | None = None,
        display_name: str | None = None,
    ) -> None:
        """Push committed values into the live leaderboard; never fail the committed write."""
        if self._leaderboard is None:
            return
        try:
            self._leaderboard.update_player(
                uid, credits=credits, correct=correct, display_name=display_name
            )
        except Exception:
            logger.warning("Failed to update leaderboard for user %s", uid, exc_info=True)

    @staticmethod
    def _validate_positive_amount(value: float) -> float:
        if isinstance(value, bool) or not isinstance(value, Real):
            raise ValueError("Credits value must be positive")
        amount = float(value)
        if not math.isfinite(amount) or amount <= 0:
            raise ValueError("Credits value must be positive")
        return amount

    @staticmethod
    def _validate_positive_int(value: int, field_name: str) -> int:
        if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
            raise ValueError(f"{field_name} must be a positive integer")
        return value

    @staticmethod
    def _validate_non_negative_int(value: int, field_name: str) -> int:
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise ValueError(f"{field_name} must be a non-negative integer")
        return value

    @staticmethod
    def _normalize_display_name(value: object) -> str | None:
        if not isinstance(value, str):
            return None
        stripped = value.strip()
        return stripped or None

    @staticmethod
    def _extract_nested_dict(data: dict[str, object], *keys: str) -> dict[str, object]:
        current: object = data
        for key in keys:
            if not isinstance(current, dict):
                return {}
            current = current.get(key)
        return current if isinstance(current, dict) else {}

    @classmethod
    def _build_updated_flashcard_stats(
        cls,
        data: dict[str, object],
        *,
        verdict: Verdict,
        score: int,
        credits_received: int,
    ) -> dict[str, int]:
        current = cls._extract_nested_dict(data, "stats", "flashcards")
        answered = int(current.get("answered", 0)) + 1
        correct = int(current.get("correct", 0)) + (1 if verdict == Verdict.CORRECT else 0)
        partial = int(current.get("partial", 0)) + (1 if verdict == Verdict.PARTIAL else 0)
        incorrect = int(current.get("incorrect", 0)) + (1 if verdict == Verdict.INCORRECT else 0)
        total_score_sum = int(current.get("total_score_sum", 0)) + score
        credits_earned = int(current.get("credits_earned", 0)) + credits_received
        return {
            "answered": answered,
            "correct": correct,
            "partial": partial,
            "incorrect": incorrect,
            "total_score_sum": total_score_sum,
            "credits_earned": credits_earned,
        }

    @classmethod
    def _build_updated_game_stats(
        cls,
        data: dict[str, object],
        *,
        game: GameType,
        bet: int,
        payout: int,
    ) -> dict[str, int]:
        current = cls._extract_nested_dict(data, "stats", "games", game.value)
        prev_wagered = int(current.get("total_wagered", 0))
        prev_payout = int(current.get("total_payout", 0))
        prev_net = int(current.get("net_credits", prev_payout - prev_wagered))
        net_delta = payout - bet
        win_value = payout if game == GameType.SLOTS else max(0, net_delta)

        return {
            "rounds_played": int(current.get("rounds_played", 0)) + 1,
            "games_won": int(current.get("games_won", 0)) + (1 if payout > bet else 0),
            "total_wagered": prev_wagered + bet,
            "total_payout": prev_payout + payout,
            "net_credits": prev_net + net_delta,
            "biggest_bet": max(int(current.get("biggest_bet", 0)), bet),
            "biggest_win": max(int(current.get("biggest_win", 0)), win_value),
        }

    @staticmethod
    def _transaction_document(value: float, reason: str) -> dict[str, object]:
        return {
            "value": float(value),
            "Reason": reason,
            "timestamp": SERVER_TIMESTAMP,
        }

    def _validate_uid(self, uid: str) -> None:
        # Firebase custom UIDs can contain slashes, but a document ID cannot.
        # Never let a UID select a nested Firestore path.
        if "/" in uid or uid in {".", ".."}:
            raise AuthenticationError()

    def _modify_credits(
        self,
        user: AuthenticatedUser,
        value: float,
        reason: str,
    ) -> None:
        if isinstance(value, bool) or not isinstance(value, Real):
            raise ValueError("Credits value must not be zero")
        signed_amount = float(value)
        if not math.isfinite(signed_amount) or signed_amount == 0:
            raise ValueError("Credits value must not be zero")
        self._validate_uid(user.uid)

        user_reference = self._db.collection("users").document(user.uid)

        @firestore.transactional
        def modify(transaction, reference, signed_amount):
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                raise ProfileUnavailableError()
            data = snapshot.to_dict() or {}
            current_credits = data.get("credits", 0)
            new_credits = current_credits + signed_amount
            transaction.update(
                reference,
                {"credits": new_credits},
            )
            transaction_reference = reference.collection("transactions").document()
            transaction.create(
                transaction_reference,
                self._transaction_document(signed_amount, reason),
            )
            return new_credits

        try:
            transaction = self._db.transaction()
            new_credits = modify(transaction, user_reference, signed_amount)
        except (GoogleAPICallError, RetryError, GoogleAuthError):
            raise ProfileUnavailableError() from None
        self._publish_to_leaderboard(user.uid, credits=new_credits)

    def add_credits(
        self,
        user: AuthenticatedUser,
        value: float,
        reason: str,
    ) -> None:
        amount = self._validate_positive_amount(value)
        self._modify_credits(user, amount, reason)

    def remove_credits(
        self,
        user: AuthenticatedUser,
        value: float,
        reason: str,
    ) -> None:
        amount = self._validate_positive_amount(value)
        self._modify_credits(user, -amount, reason)

    def record_flashcard_evaluation(
        self,
        user: AuthenticatedUser,
        *,
        verdict: Verdict,
        score: int,
        credits_received: int,
        reason: str,
    ) -> None:
        """Atomically record flashcard learning stats and credit any earned reward."""
        if not isinstance(verdict, Verdict):
            raise ValueError("Verdict must be a valid Verdict")
        self._validate_non_negative_int(score, "Score")
        if score > 100:
            raise ValueError("Score must be between 0 and 100")
        self._validate_non_negative_int(credits_received, "Credits received")
        self._validate_uid(user.uid)

        user_reference = self._db.collection("users").document(user.uid)

        @firestore.transactional
        def record(transaction, reference) -> tuple[float, int]:
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                raise ProfileUnavailableError()
            data = snapshot.to_dict() or {}
            flashcard_stats = self._build_updated_flashcard_stats(
                data,
                verdict=verdict,
                score=score,
                credits_received=credits_received,
            )
            updates: dict[str, object] = {"stats.flashcards": flashcard_stats}
            new_credits = data.get("credits", 0)
            if credits_received > 0:
                new_credits = new_credits + float(credits_received)
                updates["credits"] = new_credits
                transaction.create(
                    reference.collection("transactions").document(),
                    self._transaction_document(float(credits_received), reason),
                )
            transaction.update(reference, updates)
            return new_credits, flashcard_stats["correct"]

        try:
            transaction = self._db.transaction()
            new_credits, new_correct = record(transaction, user_reference)
        except (GoogleAPICallError, RetryError, GoogleAuthError):
            raise ProfileUnavailableError() from None
        self._publish_to_leaderboard(user.uid, credits=new_credits, correct=new_correct)

    def settle_game_wager(
        self,
        user: AuthenticatedUser,
        bet: int,
        payout: int,
        bet_reason: str,
        win_reason: str,
        *,
        game: GameType | None = None,
    ) -> int:
        """Atomically verify balance, deduct wager, credit payout, log transactions, and record stats."""
        self._validate_positive_int(bet, "Bet amount")
        self._validate_non_negative_int(payout, "Payout amount")
        if game is not None and not isinstance(game, GameType):
            raise ValueError("Game must be a valid GameType")
        self._validate_uid(user.uid)

        user_reference = self._db.collection("users").document(user.uid)

        @firestore.transactional
        def settle(transaction, reference) -> int:
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                raise ProfileUnavailableError()
            data = snapshot.to_dict() or {}
            current_credits = int(data.get("credits", 0))
            if current_credits < bet:
                raise InsufficientCreditsError()
            new_credits = current_credits - bet + payout
            updates: dict[str, object] = {"credits": new_credits}
            if game is not None:
                updates[f"stats.games.{game.value}"] = self._build_updated_game_stats(
                    data, game=game, bet=bet, payout=payout
                )
            transaction.update(reference, updates)
            transactions = reference.collection("transactions")
            transaction.create(
                transactions.document(),
                self._transaction_document(-bet, bet_reason),
            )
            if payout > 0:
                transaction.create(
                    transactions.document(),
                    self._transaction_document(payout, win_reason),
                )
            return new_credits

        try:
            transaction = self._db.transaction()
            new_credits = settle(transaction, user_reference)
        except (GoogleAPICallError, RetryError, GoogleAuthError):
            raise ProfileUnavailableError() from None
        self._publish_to_leaderboard(user.uid, credits=new_credits)
        return new_credits

    def deduct_game_wager(
        self,
        user: AuthenticatedUser,
        amount: int,
        reason: str,
    ) -> int:
        """Atomically verify balance, deduct an upfront wager, and log the debit."""
        return self.settle_game_wager(
            user,
            bet=amount,
            payout=0,
            bet_reason=reason,
            win_reason="",
        )

    def credit_game_payout(
        self,
        user: AuthenticatedUser,
        amount: int,
        reason: str,
        *,
        game: GameType | None = None,
        bet: int | None = None,
    ) -> int:
        """Atomically credit a positive payout or refund, log transaction, and optionally record stats."""
        self._validate_positive_int(amount, "Payout amount")
        if game is not None:
            if not isinstance(game, GameType):
                raise ValueError("Game must be a valid GameType")
            if bet is None:
                raise ValueError("Bet amount is required when recording game stats")
            self._validate_positive_int(bet, "Bet amount")
        self._validate_uid(user.uid)

        user_reference = self._db.collection("users").document(user.uid)

        @firestore.transactional
        def credit(transaction, reference) -> int:
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                raise ProfileUnavailableError()
            data = snapshot.to_dict() or {}
            current_credits = int(data.get("credits", 0))
            new_credits = current_credits + amount
            updates: dict[str, object] = {"credits": new_credits}
            if game is not None and bet is not None:
                updates[f"stats.games.{game.value}"] = self._build_updated_game_stats(
                    data, game=game, bet=bet, payout=amount
                )
            transaction.update(reference, updates)
            transaction.create(
                reference.collection("transactions").document(),
                self._transaction_document(amount, reason),
            )
            return new_credits

        try:
            transaction = self._db.transaction()
            new_credits = credit(transaction, user_reference)
        except (GoogleAPICallError, RetryError, GoogleAuthError):
            raise ProfileUnavailableError() from None
        self._publish_to_leaderboard(user.uid, credits=new_credits)
        return new_credits

    def record_game_result(
        self,
        user: AuthenticatedUser,
        *,
        game: GameType,
        bet: int,
        payout: int,
    ) -> None:
        """Atomically record statistics for a finished game round without modifying credits."""
        if not isinstance(game, GameType):
            raise ValueError("Game must be a valid GameType")
        self._validate_positive_int(bet, "Bet amount")
        self._validate_non_negative_int(payout, "Payout amount")
        self._validate_uid(user.uid)

        user_reference = self._db.collection("users").document(user.uid)

        @firestore.transactional
        def record(transaction, reference) -> None:
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                raise ProfileUnavailableError()
            data = snapshot.to_dict() or {}
            transaction.update(
                reference,
                {
                    f"stats.games.{game.value}": self._build_updated_game_stats(
                        data, game=game, bet=bet, payout=payout
                    )
                },
            )

        try:
            transaction = self._db.transaction()
            record(transaction, user_reference)
        except (GoogleAPICallError, RetryError, GoogleAuthError):
            raise ProfileUnavailableError() from None

    def get_credits(self, user: AuthenticatedUser) -> int:
        self._validate_uid(user.uid)
        snapshot = (
            self._db.collection("users")
            .document(user.uid)
            .get()
        )
        if not snapshot.exists:
            return 0
        data = snapshot.to_dict() or {}
        credits = data.get("credits", 0)
        return int(credits)

    def record_transaction(self, uid: str, value: float, reason: str) -> None:
        self._validate_uid(uid)

        reference = (
            self._db.collection("users")
            .document(uid)
            .collection("transactions")
            .document()
        )
        reference.create(self._transaction_document(value, reason))

    def get_user_stats(self, user: AuthenticatedUser) -> UserStatsResponse:
        """Read-only: return learning and minigame stats with safe zero defaults."""
        self._validate_uid(user.uid)

        try:
            snapshot = self._db.collection("users").document(user.uid).get()
            if not snapshot.exists:
                raise ProfileUnavailableError()
            data = snapshot.to_dict() or {}

            flashcards_raw = self._extract_nested_dict(data, "stats", "flashcards")
            answered = int(flashcards_raw.get("answered", 0))
            correct = int(flashcards_raw.get("correct", 0))
            partial = int(flashcards_raw.get("partial", 0))
            incorrect = int(flashcards_raw.get("incorrect", 0))
            total_score_sum = int(flashcards_raw.get("total_score_sum", 0))
            credits_earned = int(flashcards_raw.get("credits_earned", 0))
            average_score = round(total_score_sum / answered, 2) if answered > 0 else 0.0
            accuracy_rate = round((correct / answered) * 100, 2) if answered > 0 else 0.0

            flashcards = FlashcardStatsResponse(
                answered=answered,
                correct=correct,
                partial=partial,
                incorrect=incorrect,
                total_score_sum=total_score_sum,
                credits_earned=credits_earned,
                average_score=average_score,
                accuracy_rate=accuracy_rate,
            )

            per_game: dict[GameType, SingleGameStatsResponse] = {}
            for game in GameType:
                game_raw = self._extract_nested_dict(data, "stats", "games", game.value)
                total_wagered = int(game_raw.get("total_wagered", 0))
                total_payout = int(game_raw.get("total_payout", 0))
                net_credits = int(game_raw.get("net_credits", total_payout - total_wagered))
                per_game[game] = SingleGameStatsResponse(
                    rounds_played=int(game_raw.get("rounds_played", 0)),
                    games_won=int(game_raw.get("games_won", 0)),
                    total_wagered=total_wagered,
                    total_payout=total_payout,
                    net_credits=net_credits,
                    biggest_bet=int(game_raw.get("biggest_bet", 0)),
                    biggest_win=int(game_raw.get("biggest_win", 0)),
                )

            game_values = list(per_game.values())
            games = GamesStatsResponse(
                ruleta=per_game[GameType.RULETA],
                slots=per_game[GameType.SLOTS],
                blackjack=per_game[GameType.BLACKJACK],
                games_played=sum(item.rounds_played for item in game_values),
                games_won=sum(item.games_won for item in game_values),
                total_wagered=sum(item.total_wagered for item in game_values),
                total_payout=sum(item.total_payout for item in game_values),
                net_game_profit=sum(item.net_credits for item in game_values),
                biggest_bet=max((item.biggest_bet for item in game_values), default=0),
                biggest_win=max((item.biggest_win for item in game_values), default=0),
            )
            return UserStatsResponse(flashcards=flashcards, games=games)
        except (GoogleAPICallError, RetryError, GoogleAuthError, ValidationError, TypeError, ValueError):
            raise ProfileUnavailableError() from None

    @staticmethod
    def _validate_transaction_cursor(cursor: str | None) -> str | None:
        if cursor is None:
            return None
        if (
            not isinstance(cursor, str)
            or not cursor
            or cursor.strip() != cursor
            or "/" in cursor
            or cursor in {".", ".."}
        ):
            raise InvalidTransactionCursorError()
        return cursor

    @staticmethod
    def _parse_transaction_item(snapshot: object) -> TransactionItemResponse:
        doc_id = getattr(snapshot, "id", None)
        data = snapshot.to_dict() if hasattr(snapshot, "to_dict") else None
        if not isinstance(doc_id, str) or not doc_id or not isinstance(data, dict):
            raise ValueError("Invalid transaction document")
        payload = dict(data)
        if "Reason" not in payload and "reason" in payload:
            payload["Reason"] = payload["reason"]
        tx = CreditTransaction.model_validate(payload)
        return TransactionItemResponse(
            id=doc_id,
            value=tx.value,
            reason=tx.Reason,
            timestamp=tx.timestamp,
        )

    def get_transactions(
        self,
        user: AuthenticatedUser,
        *,
        limit: int = 20,
        cursor: str | None = None,
    ) -> TransactionHistoryResponse:
        """Read-only: return cursor-paginated credit transactions ordered newest-first."""
        self._validate_uid(user.uid)
        self._validate_positive_int(limit, "Limit")
        if limit > 100:
            raise ValueError("Limit must be between 1 and 100")
        validated_cursor = self._validate_transaction_cursor(cursor)

        try:
            user_reference = self._db.collection("users").document(user.uid)
            user_snapshot = user_reference.get()
            if not user_snapshot.exists:
                raise ProfileUnavailableError()

            transactions_reference = user_reference.collection("transactions")
            query = transactions_reference.order_by(
                "timestamp", direction=firestore.Query.DESCENDING
            )
            if validated_cursor is not None:
                cursor_snapshot = transactions_reference.document(validated_cursor).get()
                if not cursor_snapshot.exists:
                    raise InvalidTransactionCursorError()
                cursor_data = cursor_snapshot.to_dict() or {}
                if cursor_data.get("timestamp") is None:
                    raise InvalidTransactionCursorError()
                query = query.start_after(cursor_snapshot)

            snapshots = list(query.limit(limit + 1).get())
            has_more = len(snapshots) > limit
            page_snapshots = snapshots[:limit]
            items = [self._parse_transaction_item(snapshot) for snapshot in page_snapshots]
            next_cursor = items[-1].id if has_more and items else None
            return TransactionHistoryResponse(
                items=items,
                limit=limit,
                next_cursor=next_cursor,
                has_more=has_more,
            )
        except (InvalidTransactionCursorError, ProfileUnavailableError):
            raise
        except InvalidArgument:
            if validated_cursor is not None:
                raise InvalidTransactionCursorError() from None
            raise ProfileUnavailableError() from None
        except (GoogleAPICallError, RetryError, GoogleAuthError, ValidationError, TypeError, ValueError):
            raise ProfileUnavailableError() from None

    def get_current_user(self, user: AuthenticatedUser) -> CurrentUserResponse:
        """Read-only for credits/profile; best-effort backfill for missing display_name."""
        self._validate_uid(user.uid)

        try:
            reference = self._db.collection("users").document(user.uid)
            snapshot = reference.get()
            if not snapshot.exists:
                raise ProfileUnavailableError()
            data = snapshot.to_dict() or {}
            profile = UserProfile.model_validate(data)
        except (GoogleAPICallError, RetryError, GoogleAuthError, ValidationError):
            raise ProfileUnavailableError() from None

        stored_display_name = self._normalize_display_name(data.get("display_name"))
        token_display_name = self._normalize_display_name(user.display_name)
        if stored_display_name is None and token_display_name is not None:
            try:
                reference.update({"display_name": token_display_name})
            except (GoogleAPICallError, RetryError, GoogleAuthError) as exc:
                logger.warning("Failed to backfill display_name for user %s: %s", user.uid, exc)
            else:
                self._publish_to_leaderboard(user.uid, display_name=token_display_name)

        # The name stored in Firestore is the source of truth; the token is only a fallback.
        return self._build_response(user, profile, stored_display_name or token_display_name)

    def register_user(self, user: AuthenticatedUser, username: str | None = None) -> CurrentUserResponse:
        """Create users/{uid} only if it does not exist; an existing profile is never changed.

        display_name is the username chosen at sign-up, falling back to the token's name
        (e.g. Google/Facebook sign-up, which skips the form).
        """
        self._validate_uid(user.uid)

        try:
            reference = self._db.collection("users").document(user.uid)
            initial_doc: dict[str, object] = {"created_at": SERVER_TIMESTAMP, "credits": 0}
            display_name = self._normalize_display_name(username) or self._normalize_display_name(
                user.display_name
            )
            if display_name is not None:
                initial_doc["display_name"] = display_name
            try:
                reference.create(initial_doc)
            except AlreadyExists:
                raise ProfileAlreadyExistsError() from None
            self._publish_to_leaderboard(user.uid, credits=0, display_name=display_name)
            snapshot = reference.get()
            if not snapshot.exists:
                raise ProfileUnavailableError()
            profile = UserProfile.model_validate(snapshot.to_dict())
        except (GoogleAPICallError, RetryError, GoogleAuthError, ValidationError):
            raise ProfileUnavailableError() from None

        return self._build_response(user, profile, display_name)

    @staticmethod
    def _build_response(
        user: AuthenticatedUser, profile: UserProfile, display_name: str | None
    ) -> CurrentUserResponse:
        return CurrentUserResponse(
            **(user.model_dump() | {"display_name": display_name}), profile=profile
        )
