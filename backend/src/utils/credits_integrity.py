"""Helper for verifying balance integrity against transaction history in Cloud Firestore."""

import math
from dataclasses import dataclass
from typing import Any

from google.cloud.firestore import Client

from src.utils.exceptions import CreditsIntegrityError, ProfileUnavailableError


@dataclass(frozen=True)
class CreditsIntegrityReport:
    """Report detailing balance integrity for a user."""

    uid: str
    current_credits: float
    transactions_sum: float
    transactions_count: int
    is_valid: bool
    discrepancy: float


def calculate_transactions_sum_from_records(transactions: list[dict[str, Any]]) -> float:
    """Sum 'value' fields from a list of transaction dictionaries."""
    total = 0.0
    for tx in transactions:
        val = tx.get("value", 0.0)
        if isinstance(val, (int, float)) and math.isfinite(val):
            total += float(val)
    return round(total, 4)


def check_credits_integrity(
    db: Client,
    uid: str,
    raise_on_mismatch: bool = False,
) -> CreditsIntegrityReport:
    """
    Verify that the user's current 'credits' in users/{uid} matches the sum of
    all 'value' fields across users/{uid}/transactions/*.

    :param db: Google Cloud Firestore client.
    :param uid: Target user's unique identifier.
    :param raise_on_mismatch: If True, raises CreditsIntegrityError when balance diverges.
    :return: CreditsIntegrityReport containing detailed verification data.
    """
    if not uid or "/" in uid or uid in {".", ".."}:
        raise ValueError("Invalid user UID")

    user_ref = db.collection("users").document(uid)
    user_snapshot = user_ref.get()

    if not user_snapshot.exists:
        raise ProfileUnavailableError("User document does not exist")

    user_data = user_snapshot.to_dict() or {}
    raw_credits = user_data.get("credits", 0)
    current_credits = float(raw_credits) if isinstance(raw_credits, (int, float)) else 0.0

    transactions_collection = user_ref.collection("transactions")
    tx_snapshots = transactions_collection.get()

    transactions_sum = 0.0
    count = 0
    for doc in tx_snapshots:
        doc_data = doc.to_dict() or {}
        val = doc_data.get("value", 0.0)
        if isinstance(val, (int, float)) and math.isfinite(val):
            transactions_sum += float(val)
        count += 1

    transactions_sum = round(transactions_sum, 4)
    discrepancy = round(current_credits - transactions_sum, 4)
    is_valid = math.isclose(current_credits, transactions_sum, abs_tol=1e-4)

    report = CreditsIntegrityReport(
        uid=uid,
        current_credits=current_credits,
        transactions_sum=transactions_sum,
        transactions_count=count,
        is_valid=is_valid,
        discrepancy=discrepancy,
    )

    if raise_on_mismatch and not is_valid:
        raise CreditsIntegrityError(
            f"Credits integrity failed for user {uid}: "
            f"balance={current_credits}, sum(transactions)={transactions_sum}, diff={discrepancy}"
        )

    return report


def verify_credits_integrity(db: Client, uid: str) -> bool:
    """Convenience helper returning True if credits match transactions sum, False otherwise."""
    report = check_credits_integrity(db, uid, raise_on_mismatch=False)
    return report.is_valid
