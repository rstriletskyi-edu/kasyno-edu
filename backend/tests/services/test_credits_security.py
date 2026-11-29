from pathlib import Path
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from src.main import create_app
from src.services.user_service import UserService
from src.utils.credits_integrity import (
    calculate_transactions_sum_from_records,
    check_credits_integrity,
    verify_credits_integrity,
)
from src.utils.exceptions import (
    AuthenticationError,
    CreditsIntegrityError,
    ProfileUnavailableError,
)
from tests.fakes.auth import DEFAULT_UID, make_user
from tests.fakes.firestore import FakeFirestoreDB


# ==============================================================================
# 1. Próba zapisu salda z poziomu klienta oraz reguły Firestore Security Rules
# ==============================================================================


def test_firestore_rules_strictly_deny_client_writes_to_users_and_transactions() -> None:
    """Weryfikacja reguł firestore.rules pod kątem wymogów bezpieczeństwa:
    - Odczyt dokumentu profilu users/{userId} dozwolony wyłącznie dla zalogowanego właściciela (isOwner).
    - Listing całej kolekcji users zablokowany (ochrona przed enumeracją).
    - Zapis (write) do users/{userId} całkowicie zablokowany dla klienta webowego.
    - Zapis (write) do users/{userId}/transactions/{txId} całkowicie zablokowany dla klienta webowego.
    """
    rules_path = Path(__file__).resolve().parents[3] / "firestore.rules"
    assert rules_path.is_file(), "Plik firestore.rules musi istnieć w katalogu głównym projektu"

    content = rules_path.read_text(encoding="utf-8")

    # Weryfikacja definicji funkcji pomocniczych
    assert "function isAuthenticated()" in content
    assert "request.auth != null" in content
    assert "function isOwner(userId)" in content
    assert "request.auth.uid == userId" in content

    # Weryfikacja reguł dla match /users/{userId}
    assert "match /users/{userId}" in content
    assert "allow get: if isOwner(userId);" in content
    assert "allow list: if false;" in content
    assert "allow write: if false;" in content

    # Weryfikacja reguł dla podkolekcji transactions
    assert "match /transactions/{transactionId}" in content
    assert "allow read: if isOwner(userId);" in content
    assert "allow write: if false;" in content


def test_client_cannot_modify_credits_via_api(monkeypatch: pytest.MonkeyPatch) -> None:
    """Klient API nie ma żadnej bezpośredniej metody ani endpointu (POST/PUT/PATCH)
    pozwalającego na nadpisanie lub manipulację polem 'credits'.
    """
    monkeypatch.setattr("src.main.init_firebase", lambda settings: False)
    app = create_app()

    with TestClient(app) as client:
        # Próba bezpośredniego wysłania credits przez POST / PUT / PATCH na /api/auth/me
        res_post = client.post("/api/auth/me", json={"credits": 999999})
        assert res_post.status_code == 405  # Method Not Allowed

        res_put = client.put("/api/auth/me", json={"credits": 999999})
        assert res_put.status_code == 405

        res_patch = client.patch("/api/auth/me", json={"credits": 999999})
        assert res_patch.status_code == 405


# ==============================================================================
# 2. Testy przekazania ujemnej kwoty, zera lub nieliczbowych wartości
# ==============================================================================


@pytest.mark.parametrize("invalid_amount", [-100.0, -1.0, -0.01, 0, 0.0])
def test_add_credits_rejects_negative_or_zero_amount(invalid_amount: float) -> None:
    """add_credits musi odrzucać kwoty ujemne oraz zero."""
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    with pytest.raises(ValueError, match="Credits value must be positive"):
        service.add_credits(user, invalid_amount, "Atak ujemną kwotą")

    # Stan salda i brak zarejestrowanych transakcji
    assert db.state["credits"] == 100
    assert len(db.state["transactions"]) == 0


@pytest.mark.parametrize("invalid_amount", [-50.0, -0.5, 0, 0.0])
def test_remove_credits_rejects_negative_or_zero_amount(invalid_amount: float) -> None:
    """remove_credits musi odrzucać kwoty ujemne oraz zero."""
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    with pytest.raises(ValueError, match="Credits value must be positive"):
        service.remove_credits(user, invalid_amount, "Atak ujemną kwotą do remove")

    assert db.state["credits"] == 100
    assert len(db.state["transactions"]) == 0


@pytest.mark.parametrize("invalid_value", [True, False, "100", None, float("nan"), float("inf"), float("-inf")])
def test_add_and_remove_credits_reject_non_numeric_and_special_types(invalid_value: object) -> None:
    """Weryfikacja rygorystycznej walidacji typów (odrzucanie boolean, string, NaN, Inf)."""
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user()

    with pytest.raises(ValueError, match="Credits value must be positive"):
        service.add_credits(user, invalid_value, "Test typu")  # type: ignore[arg-type]

    with pytest.raises(ValueError, match="Credits value must be positive"):
        service.remove_credits(user, invalid_value, "Test typu")  # type: ignore[arg-type]


# ==============================================================================
# 3. Testy bezpieczeństwa operacji na cudzym / nieprawidłowym UID
# ==============================================================================


@pytest.mark.parametrize("malicious_uid", ["../other_user", "victim/profile", "..", ".", "users/abc/def"])
def test_operations_reject_malicious_path_traversal_uid(malicious_uid: str) -> None:
    """UserService._validate_uid blokuje manipulacje ścieżką w bazie danych."""
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user(uid=malicious_uid)

    with pytest.raises(AuthenticationError):
        service.add_credits(user, 10, "Hack")

    with pytest.raises(AuthenticationError):
        service.remove_credits(user, 10, "Hack")

    with pytest.raises(AuthenticationError):
        service.get_credits(user)


def test_user_operations_are_strictly_isolated_to_own_uid() -> None:
    """Weryfikacja, że operacje kredytowe trafiają wyłącznie do dokumentu zalogowanego użytkownika."""
    db = FakeFirestoreDB(credits=100)
    service = UserService(db)  # type: ignore[arg-type]

    user_alice = make_user(uid="alice-123")
    user_bob = make_user(uid="bob-456")

    service.add_credits(user_alice, 50, "Doładowanie Alice")
    assert db.seen_uids[-1] == "alice-123"

    service.remove_credits(user_bob, 20, "Wypłata Bob")
    assert db.seen_uids[-1] == "bob-456"


# ==============================================================================
# 4. Testy kontroli integralności salda (rozjazd między sumą transakcji a credits)
# ==============================================================================


def test_credits_integrity_passes_when_transactions_sum_matches_credits() -> None:
    """Gdy suma wartości ze wszystkich dokumentów w transactions/ odpowiada
    polu credits w users/{uid}, weryfikacja kończy się sukcesem.
    """
    db = FakeFirestoreDB(credits=75.0)
    user = make_user(uid="learner-1")

    # Dodajemy i odejmujemy żetony przez UserService (tworzy wpisy w transactions)
    service = UserService(db)  # type: ignore[arg-type]
    # Stan początkowy: credits=75, transakcje dodajemy
    db.state["credits"] = 0.0
    service.add_credits(user, 100.0, "Doładowanie")
    service.remove_credits(user, 30.0, "Gra Ruleta")
    service.add_credits(user, 5.0, "Wygrana")

    # Saldo wynosi: 0 + 100 - 30 + 5 = 75.0
    assert db.state["credits"] == 75.0

    report = check_credits_integrity(db, "learner-1", raise_on_mismatch=True)  # type: ignore[arg-type]
    assert report.is_valid is True
    assert report.current_credits == 75.0
    assert report.transactions_sum == 75.0
    assert report.discrepancy == 0.0
    assert report.transactions_count == 3
    assert verify_credits_integrity(db, "learner-1") is True  # type: ignore[arg-type]


def test_credits_integrity_detects_discrepancy_when_credits_artificially_inflated() -> None:
    """Gdy pole credits zostanie sztucznie zawyżone (np. bezpośrednia manipulacja w bazie),
    helper wykrywa rozjazd i podnosi CreditsIntegrityError.
    """
    db = FakeFirestoreDB(credits=0.0)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user(uid="learner-2")

    service.add_credits(user, 100.0, "Doładowanie")
    service.remove_credits(user, 40.0, "Gra Sloty")
    # Prawdziwe saldo: 60.0

    # Atak/błąd: saldo w dokumencie users/{uid} zostało zmienione na 1000.0 bez transakcji
    db.state["credits"] = 1000.0

    report = check_credits_integrity(db, "learner-2", raise_on_mismatch=False)  # type: ignore[arg-type]
    assert report.is_valid is False
    assert report.current_credits == 1000.0
    assert report.transactions_sum == 60.0
    assert report.discrepancy == 940.0
    assert verify_credits_integrity(db, "learner-2") is False  # type: ignore[arg-type]

    # Z flagą raise_on_mismatch=True rzuca wyjątek dziedzinowy
    with pytest.raises(CreditsIntegrityError, match="balance=1000.0, sum\\(transactions\\)=60.0"):
        check_credits_integrity(db, "learner-2", raise_on_mismatch=True)  # type: ignore[arg-type]


def test_credits_integrity_detects_discrepancy_when_credits_artificially_deflated() -> None:
    """Gdy pole credits jest niższe niż suma zatwierdzonych transakcji."""
    db = FakeFirestoreDB(credits=0.0)
    service = UserService(db)  # type: ignore[arg-type]
    user = make_user(uid="learner-3")

    service.add_credits(user, 200.0, "Doładowanie")
    # Saldo wynosi 200.0, zmieniamy na 50.0
    db.state["credits"] = 50.0

    report = check_credits_integrity(db, "learner-3", raise_on_mismatch=False)  # type: ignore[arg-type]
    assert report.is_valid is False
    assert report.discrepancy == -150.0


def test_credits_integrity_new_account_with_zero_credits_and_no_transactions() -> None:
    """Nowo zarejestrowany użytkownik z credits=0 i pustą podkolekcją transactions jest poprawny."""
    db = FakeFirestoreDB(credits=0)
    report = check_credits_integrity(db, "new-user-uid", raise_on_mismatch=True)  # type: ignore[arg-type]

    assert report.is_valid is True
    assert report.current_credits == 0.0
    assert report.transactions_sum == 0.0
    assert report.transactions_count == 0


def test_credits_integrity_nonexistent_user_raises_profile_unavailable() -> None:
    """Sprawdzenie integralności dla nieistniejącego użytkownika podnosi ProfileUnavailableError."""
    db = FakeFirestoreDB(exists=False)

    with pytest.raises(ProfileUnavailableError):
        check_credits_integrity(db, "missing-uid")  # type: ignore[arg-type]


def test_calculate_transactions_sum_from_records_handles_floats_and_invalid_data() -> None:
    """Test jednostkowy funkcji pomocniczej sumującej wartości transakcji."""
    records = [
        {"value": 10.5, "Reason": "A"},
        {"value": -3.2, "Reason": "B"},
        {"value": 0.0, "Reason": "C"},
        {"value": "invalid", "Reason": "Corrupted"},
        {"Reason": "No value"},
    ]
    assert calculate_transactions_sum_from_records(records) == 7.3
