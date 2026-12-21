import pytest

from src.services.flashcard_service import FlashcardService
from src.utils.exceptions import NoFlashcardsAvailableError
from tests.fakes.realtime_db import FakeRealtimeRef


def _patch_db(monkeypatch: pytest.MonkeyPatch, questions_data: object) -> None:
    root = FakeRealtimeRef({"questions": questions_data})
    monkeypatch.setattr("src.services.flashcard_service.get_realtime_db", lambda: root)


def test_get_flashcard_ids_filters_unsafe_keys_and_non_dicts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_db(
        monkeypatch,
        {
            "card-1": {"question": "Q1", "expected_answer": "A1"},
            "card-2": {"question": "Q2", "expected_answer": "A2"},
            "bad.key": {"question": "Q3", "expected_answer": "A3"},
            "bad$key": {"question": "Q4", "expected_answer": "A4"},
            "not-a-dict": "invalid",
        },
    )

    assert FlashcardService("questions").get_flashcard_ids() == ["card-1", "card-2"]


def test_get_flashcard_ids_returns_empty_when_snapshot_is_not_dict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_db(monkeypatch, None)
    assert FlashcardService("questions").get_flashcard_ids() == []

    _patch_db(monkeypatch, ["unexpected-list"])
    assert FlashcardService("questions").get_flashcard_ids() == []


def test_get_flashcard_by_id_returns_model_with_fallbacks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_db(
        monkeypatch,
        {
            "card-1": {
                "id": "custom-id",
                "question": "Ile wynosi 2+2?",
                "expected_answer": "4",
                "category": "Matematyka",
            },
            "card-2": {
                "id": "   ",
                "question": "Stolica Polski?",
                "expected_answer": "Warszawa",
                "category": "",
            },
        },
    )
    service = FlashcardService("questions")

    first = service.get_flashcard_by_id("card-1")
    assert first.id == "custom-id"
    assert first.question == "Ile wynosi 2+2?"
    assert first.expected_answer == "4"
    assert first.category == "Matematyka"

    second = service.get_flashcard_by_id("card-2")
    assert second.id == "card-2"
    assert second.category == "Ogólne"


@pytest.mark.parametrize(
    "bad_id",
    ["", "missing", "bad.id", "bad$id", "bad#id", "bad[id]", "a/b"],
)
def test_get_flashcard_by_id_rejects_missing_and_unsafe_keys(
    monkeypatch: pytest.MonkeyPatch,
    bad_id: str,
) -> None:
    _patch_db(monkeypatch, {"card-1": {"question": "Q", "expected_answer": "A"}})

    with pytest.raises(NoFlashcardsAvailableError):
        FlashcardService("questions").get_flashcard_by_id(bad_id)


@pytest.mark.parametrize(
    "record",
    [
        "not-a-dict",
        {},
        {"question": "   ", "expected_answer": "A"},
        {"question": "Q", "expected_answer": "   "},
        {"question": 123, "expected_answer": "A"},
        {"content": "Q", "answer": "A"},
    ],
)
def test_get_flashcard_by_id_rejects_malformed_records(
    monkeypatch: pytest.MonkeyPatch,
    record: object,
) -> None:
    _patch_db(monkeypatch, {"card-1": record})

    with pytest.raises(NoFlashcardsAvailableError):
        FlashcardService("questions").get_flashcard_by_id("card-1")


def test_get_random_flashcard_excludes_ids_and_handles_exhaustion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_db(
        monkeypatch,
        {
            "card-1": {"question": "Q1", "expected_answer": "A1"},
            "card-2": {"question": "Q2", "expected_answer": "A2"},
        },
    )
    service = FlashcardService("questions")

    picked = service.get_random_flashcard(["card-1"])
    assert picked.id == "card-2"
    assert picked.question == "Q2"

    with pytest.raises(NoFlashcardsAvailableError):
        service.get_random_flashcard(["card-1", "card-2"])


def test_list_flashcards_sorts_deterministically_and_slices_pages(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Unordered keys, custom ids, tie-breaking by key, and default category fallback
    _patch_db(
        monkeypatch,
        {
            "key-z": {"id": "c-03", "question": "Q3", "expected_answer": "A3", "category": "Historia"},
            "key-b": {"id": "c-02", "question": "Q2b", "expected_answer": "A2b"},
            "key-a": {"id": "c-02", "question": "Q2a", "expected_answer": "A2a", "category": "   "},
            "c-01": {"question": "Q1", "expected_answer": "A1", "category": "Matematyka"},
            "c-04": {"question": "Q4", "expected_answer": "A4"},
        },
    )
    service = FlashcardService("questions")

    page1 = service.list_flashcards(page=1, page_size=2)
    assert page1.page == 1
    assert page1.page_size == 2
    assert page1.total == 5
    assert page1.total_pages == 3
    assert [(item.id, item.question, item.category) for item in page1.items] == [
        ("c-01", "Q1", "Matematyka"),
        ("c-02", "Q2a", "Ogólne"),
    ]

    page2 = service.list_flashcards(page=2, page_size=2)
    assert [(item.id, item.question) for item in page2.items] == [
        ("c-02", "Q2b"),
        ("c-03", "Q3"),
    ]

    page3 = service.list_flashcards(page=3, page_size=2)
    assert [(item.id, item.question, item.expected_answer) for item in page3.items] == [
        ("c-04", "Q4", "A4"),
    ]

    out_of_range = service.list_flashcards(page=4, page_size=2)
    assert out_of_range.items == []
    assert out_of_range.page == 4
    assert out_of_range.page_size == 2
    assert out_of_range.total == 5
    assert out_of_range.total_pages == 3

    # Reversed snapshot insertion order produces identical page 1
    _patch_db(
        monkeypatch,
        {
            "c-04": {"question": "Q4", "expected_answer": "A4"},
            "c-01": {"question": "Q1", "expected_answer": "A1", "category": "Matematyka"},
            "key-a": {"id": "c-02", "question": "Q2a", "expected_answer": "A2a", "category": "   "},
            "key-b": {"id": "c-02", "question": "Q2b", "expected_answer": "A2b"},
            "key-z": {"id": "c-03", "question": "Q3", "expected_answer": "A3", "category": "Historia"},
        },
    )
    assert service.list_flashcards(page=1, page_size=2) == page1

    # Exact division boundary (4 cards with page_size=2 -> total_pages=2)
    _patch_db(
        monkeypatch,
        {
            f"c-{i}": {"question": f"Q{i}", "expected_answer": f"A{i}"}
            for i in range(1, 5)
        },
    )
    exact = service.list_flashcards(page=2, page_size=2)
    assert exact.total == 4
    assert exact.total_pages == 2
    assert len(exact.items) == 2


def test_list_flashcards_handles_empty_and_non_dict_snapshots(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = FlashcardService("questions")
    for snapshot in (None, {}, ["unexpected-list"]):
        _patch_db(monkeypatch, snapshot)
        result = service.list_flashcards(page=1, page_size=20)
        assert result.items == []
        assert result.page == 1
        assert result.page_size == 20
        assert result.total == 0
        assert result.total_pages == 0


def test_list_flashcards_skips_malformed_and_unsafe_entries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_db(
        monkeypatch,
        {
            "bad.key": {"question": "Q", "expected_answer": "A"},
            "bad$key": {"question": "Q", "expected_answer": "A"},
            "not-a-dict": "invalid",
            "empty-dict": {},
            "legacy-schema": {"content": "Q", "answer": "A"},
            "blank-question": {"question": "   ", "expected_answer": "A"},
            "blank-expected-answer": {"question": "Q", "expected_answer": "   "},
            "non-str-question": {"question": 123, "expected_answer": "A"},
            "non-str-expected-answer": {"question": "Q", "expected_answer": None},
            "valid-2": {"question": "Q2", "expected_answer": "A2", "category": "Fizyka"},
            "valid-1": {"question": "Q1", "expected_answer": "A1"},
        },
    )
    result = FlashcardService("questions").list_flashcards(page=1, page_size=10)
    assert result.total == 2
    assert result.total_pages == 1
    assert [(item.id, item.question, item.expected_answer, item.category) for item in result.items] == [
        ("valid-1", "Q1", "A1", "Ogólne"),
        ("valid-2", "Q2", "A2", "Fizyka"),
    ]


@pytest.mark.parametrize(("page", "page_size"), [(0, 20), (-1, 20), (1, 0), (1, -5)])
def test_list_flashcards_rejects_non_positive_pagination_args(
    page: int,
    page_size: int,
) -> None:
    with pytest.raises(ValueError):
        FlashcardService("questions").list_flashcards(page=page, page_size=page_size)


def test_flashcard_id_round_trip_when_rtdb_key_matches_id_or_id_omitted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_db(
        monkeypatch,
        {
            "question_001": {"id": "question_001", "question": "Q1", "expected_answer": "A1"},
            "question_002": {"question": "Q2", "expected_answer": "A2"},
        },
    )
    service = FlashcardService("questions")

    listed = service.list_flashcards(page=1, page_size=10)
    assert [item.id for item in listed.items] == ["question_001", "question_002"]
    for item in listed.items:
        assert service.get_flashcard_by_id(item.id) == item

    seen: list[str] = []
    for _ in range(2):
        card = service.get_random_flashcard(seen)
        assert service.get_flashcard_by_id(card.id) == card
        assert card.id not in seen
        seen.append(card.id)

    assert set(seen) == {"question_001", "question_002"}
    with pytest.raises(NoFlashcardsAvailableError):
        service.get_random_flashcard(seen)


def test_mismatched_inner_id_breaks_key_lookup_and_exclusion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_db(
        monkeypatch,
        {
            "question_005": {"id": "5", "question": "Q5", "expected_answer": "A5"},
        },
    )
    service = FlashcardService("questions")

    card = service.get_flashcard_by_id("question_005")
    assert card.id == "5"

    with pytest.raises(NoFlashcardsAvailableError):
        service.get_flashcard_by_id("5")

    assert service.get_random_flashcard(["5"]).id == "5"
    with pytest.raises(NoFlashcardsAvailableError):
        service.get_random_flashcard(["question_005"])
