from collections.abc import Callable
import copy
from datetime import datetime, timezone
from unittest.mock import Mock

from google.api_core.exceptions import AlreadyExists
from google.cloud.firestore import Query, SERVER_TIMESTAMP

DEFAULT_CREATED_AT = datetime(2026, 11, 12, tzinfo=timezone.utc)


def _apply_firestore_updates(state: dict[str, object], fields: dict[str, object]) -> None:
    doc_data = state["doc_data"]
    assert isinstance(doc_data, dict)
    for key, value in fields.items():
        if key == "credits":
            state["credits"] = value
            continue
        parts = key.split(".")
        target: dict[str, object] = doc_data
        for part in parts[:-1]:
            existing = target.get(part)
            if not isinstance(existing, dict):
                existing = {}
                target[part] = existing
            target = existing
        target[parts[-1]] = copy.deepcopy(value)


class FakeTransactionRef:
    """Simulated Firestore document reference under users/{uid}/transactions."""

    def __init__(self, doc_id: str, state: dict[str, object]) -> None:
        self.id = doc_id
        self._state = state

    def create(self, data: dict[str, object]) -> None:
        self._state["direct_transactions"].append((self.id, dict(data)))

    def get(self) -> Mock:
        error = self._state.get("transactions_get_error") or self._state.get("get_error")
        if error is not None:
            raise error
        all_tx = list(self._state.get("transactions", [])) + list(
            self._state.get("direct_transactions", [])
        )
        for tx_id, data in all_tx:
            if tx_id == self.id:
                return Mock(
                    id=self.id,
                    exists=True,
                    to_dict=Mock(return_value=copy.deepcopy(data)),
                )
        return Mock(id=self.id, exists=False, to_dict=Mock(return_value=None))


class FakeTransaction:
    """In-memory Transaction compatible with google.cloud.firestore.transactional.

    Intentionally omits `.get()` so any regression back to `transaction.get(ref)`
    fails immediately instead of hiding the SDK generator bug.
    """

    def __init__(
        self,
        state: dict[str, object],
        commit_errors: list[Exception] | None = None,
        on_retry: Callable[[int, dict[str, object]], None] | None = None,
    ) -> None:
        self._state = state
        self._commit_errors = list(commit_errors or [])
        self._on_retry = on_retry
        self._max_attempts = 5
        self._read_only = False
        self._id = b"fake-tx-id"
        self.attempts = 0
        self.updates: list[tuple[object, dict[str, object]]] = []
        self.creates: list[tuple[FakeTransactionRef, dict[str, object]]] = []
        self.committed = False
        self.rolled_back = False

    def _clean_up(self) -> None:
        self.updates.clear()
        self.creates.clear()

    def _begin(self, retry_id: object = None) -> None:
        self.attempts += 1

    def update(self, reference: object, fields: dict[str, object]) -> None:
        self.updates.append((reference, dict(fields)))

    def create(self, reference: FakeTransactionRef, data: dict[str, object]) -> None:
        self.creates.append((reference, dict(data)))

    def _commit(self) -> None:
        if self._commit_errors:
            err = self._commit_errors.pop(0)
            if self._on_retry is not None:
                self._on_retry(self.attempts, self._state)
            raise err
        for _ref, fields in self.updates:
            _apply_firestore_updates(self._state, fields)
        for ref, data in self.creates:
            self._state["transactions"].append((ref.id, data))
        self.committed = True

    def _rollback(self) -> None:
        self.updates.clear()
        self.creates.clear()
        self.rolled_back = True


def _normalize_sort_value(value: object) -> object:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    return value


class FakeTransactionsQuery:
    def __init__(
        self,
        state: dict[str, object],
        *,
        order_field: str | None = None,
        direction: str = Query.ASCENDING,
        cursor_snapshot: object | None = None,
        limit_count: int | None = None,
    ) -> None:
        self._state = state
        self._order_field = order_field
        self._direction = direction
        self._cursor_snapshot = cursor_snapshot
        self._limit_count = limit_count

    def order_by(
        self, field_path: str, direction: str = Query.ASCENDING
    ) -> "FakeTransactionsQuery":
        return FakeTransactionsQuery(
            self._state,
            order_field=field_path,
            direction=direction,
            cursor_snapshot=self._cursor_snapshot,
            limit_count=self._limit_count,
        )

    def start_after(self, snapshot: object) -> "FakeTransactionsQuery":
        return FakeTransactionsQuery(
            self._state,
            order_field=self._order_field,
            direction=self._direction,
            cursor_snapshot=snapshot,
            limit_count=self._limit_count,
        )

    def limit(self, count: int) -> "FakeTransactionsQuery":
        return FakeTransactionsQuery(
            self._state,
            order_field=self._order_field,
            direction=self._direction,
            cursor_snapshot=self._cursor_snapshot,
            limit_count=count,
        )

    def get(self) -> list[Mock]:
        error = self._state.get("transactions_get_error") or self._state.get("get_error")
        if error is not None:
            raise error
        tx_list: list[tuple[str, dict[str, object]]] = list(
            self._state.get("transactions", [])
        ) + list(self._state.get("direct_transactions", []))

        if self._order_field is not None:
            field = self._order_field
            descending = self._direction == Query.DESCENDING
            eligible = [
                (tx_id, data)
                for tx_id, data in tx_list
                if field in data and data[field] is not None
            ]
            eligible.sort(
                key=lambda item: (_normalize_sort_value(item[1][field]), item[0]),
                reverse=descending,
            )
            if self._cursor_snapshot is not None:
                cursor_id = getattr(self._cursor_snapshot, "id", "")
                cursor_data = self._cursor_snapshot.to_dict() or {}
                if field not in cursor_data or cursor_data[field] is None:
                    raise ValueError("Cursor snapshot is missing order_by field")
                cursor_key = (_normalize_sort_value(cursor_data[field]), cursor_id)
                if descending:
                    eligible = [
                        item
                        for item in eligible
                        if (_normalize_sort_value(item[1][field]), item[0]) < cursor_key
                    ]
                else:
                    eligible = [
                        item
                        for item in eligible
                        if (_normalize_sort_value(item[1][field]), item[0]) > cursor_key
                    ]
            tx_list = eligible
        elif self._cursor_snapshot is not None:
            cursor_id = getattr(self._cursor_snapshot, "id", "")
            tx_list = sorted(tx_list, key=lambda item: item[0])
            tx_list = [item for item in tx_list if item[0] > cursor_id]

        if self._limit_count is not None:
            tx_list = tx_list[: self._limit_count]

        return [
            Mock(id=tx_id, exists=True, to_dict=Mock(return_value=copy.deepcopy(data)))
            for tx_id, data in tx_list
        ]

    def stream(self):
        return iter(self.get())


class FakeTransactionsCollection:
    def __init__(self, state: dict[str, object]) -> None:
        self._state = state

    def document(self, doc_id: str | None = None) -> FakeTransactionRef:
        if doc_id is None:
            seq = self._state["next_tx_id"]
            self._state["next_tx_id"] = seq + 1
            return FakeTransactionRef(f"tx-{seq}", self._state)
        if not doc_id or "/" in doc_id or doc_id in {".", ".."}:
            raise ValueError("Invalid document ID")
        return FakeTransactionRef(doc_id, self._state)

    def order_by(
        self, field_path: str, direction: str = Query.ASCENDING
    ) -> FakeTransactionsQuery:
        return FakeTransactionsQuery(self._state).order_by(field_path, direction=direction)

    def start_after(self, snapshot: object) -> FakeTransactionsQuery:
        return FakeTransactionsQuery(self._state).start_after(snapshot)

    def limit(self, count: int) -> FakeTransactionsQuery:
        return FakeTransactionsQuery(self._state).limit(count)

    def get(self) -> list[Mock]:
        return FakeTransactionsQuery(self._state).get()

    def stream(self):
        return iter(self.get())


class FakeUserDocument:
    def __init__(self, state: dict[str, object]) -> None:
        self._state = state
        self.seen_transactions: list[object] = []
        self.create_calls: list[dict[str, object]] = []
        self.set_calls: list[tuple[tuple[object, ...], dict[str, object]]] = []
        self.update_calls: list[tuple[tuple[object, ...], dict[str, object]]] = []

    def get(self, transaction: FakeTransaction | None = None) -> Mock:
        self.seen_transactions.append(transaction)
        error = self._state.get("get_error")
        if error is not None:
            raise error
        snapshot = Mock(exists=self._state["exists"])
        if self._state["exists"]:
            data = copy.deepcopy(self._state["doc_data"])
            if "credits" in self._state:
                data["credits"] = self._state["credits"]
            snapshot.to_dict.return_value = data
        else:
            snapshot.to_dict.return_value = None
        return snapshot

    def create(self, data: dict[str, object]) -> None:
        self.create_calls.append(dict(data))
        error = self._state.get("create_error")
        if error is not None:
            raise error
        if self._state["exists"]:
            raise AlreadyExists("Profile already exists")
        self._state["exists"] = True
        doc_data = copy.deepcopy(self._state["doc_data"])
        created_at = data.get("created_at")
        if created_at is SERVER_TIMESTAMP:
            doc_data["created_at"] = DEFAULT_CREATED_AT
        elif created_at is not None:
            doc_data["created_at"] = created_at
        for key, value in data.items():
            if key not in {"created_at", "credits"}:
                doc_data[key] = copy.deepcopy(value)
        self._state["doc_data"] = doc_data
        if "credits" in data:
            self._state["credits"] = data["credits"]

    def set(self, *args: object, **kwargs: object) -> None:
        self.set_calls.append((args, kwargs))

    def update(self, *args: object, **kwargs: object) -> None:
        self.update_calls.append((args, kwargs))
        error = self._state.get("update_error")
        if error is not None:
            raise error
        if args and isinstance(args[0], dict):
            _apply_firestore_updates(self._state, args[0])

    def collection(self, name: str) -> FakeTransactionsCollection:
        assert name == "transactions"
        return FakeTransactionsCollection(self._state)


class FakeFirestoreDB:
    def __init__(
        self,
        credits: int = 500,
        exists: bool = True,
        created_at: datetime | None = DEFAULT_CREATED_AT,
        extra_fields: dict[str, object] | None = None,
        transactions: list[tuple[str, dict[str, object]]] | None = None,
        include_credits_field: bool = True,
        commit_errors: list[Exception] | None = None,
        on_retry: Callable[[int, dict[str, object]], None] | None = None,
        get_error: Exception | None = None,
        transactions_get_error: Exception | None = None,
        create_error: Exception | None = None,
        update_error: Exception | None = None,
    ) -> None:
        doc_data: dict[str, object] = {}
        if exists and created_at is not None:
            doc_data["created_at"] = created_at
        if extra_fields:
            doc_data.update(copy.deepcopy(extra_fields))

        seeded_transactions = [
            (tx_id, copy.deepcopy(data)) for tx_id, data in (transactions or [])
        ]

        self.state: dict[str, object] = {
            "exists": exists,
            "doc_data": doc_data,
            "transactions": seeded_transactions,
            "direct_transactions": [],
            "next_tx_id": len(seeded_transactions) + 1,
            "get_error": get_error,
            "transactions_get_error": transactions_get_error,
            "create_error": create_error,
            "update_error": update_error,
        }
        if include_credits_field:
            self.state["credits"] = credits
        self.seen_uids: list[str] = []
        self.transactions: list[FakeTransaction] = []
        self._commit_errors = commit_errors
        self._on_retry = on_retry
        self.user_doc = FakeUserDocument(self.state)

    @property
    def last_transaction(self) -> FakeTransaction | None:
        return self.transactions[-1] if self.transactions else None

    def collection(self, name: str) -> Mock:
        assert name == "users"
        users_col = Mock()

        def get_doc(uid: str) -> FakeUserDocument:
            self.seen_uids.append(uid)
            return self.user_doc

        users_col.document.side_effect = get_doc
        return users_col

    def transaction(self) -> FakeTransaction:
        tx = FakeTransaction(
            self.state,
            commit_errors=self._commit_errors,
            on_retry=self._on_retry,
        )
        self.transactions.append(tx)
        return tx
