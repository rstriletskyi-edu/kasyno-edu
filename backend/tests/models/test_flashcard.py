from pydantic import ValidationError
import pytest

from src.models.flashcard import (
    FlashcardResponse,
    PaginatedFlashcardsResponse,
    RandomFlashcardRequest,
)


def test_flashcard_response_validates_fields_and_defaults_category() -> None:
    card = FlashcardResponse.model_validate(
        {
            "id": "question_001",
            "question": "Co to jest CPU?",
            "expected_answer": "Centralna jednostka obliczeniowa.",
        }
    )
    assert card.id == "question_001"
    assert card.question == "Co to jest CPU?"
    assert card.expected_answer == "Centralna jednostka obliczeniowa."
    assert card.category == "Ogólne"

    with_category = FlashcardResponse.model_validate(
        {
            "id": "question_002",
            "question": "Co to jest RAM?",
            "expected_answer": "Pamięć o dostępie swobodnym.",
            "category": "Architektura",
        }
    )
    assert with_category.category == "Architektura"


@pytest.mark.parametrize(
    "payload",
    [
        {"question": "Q", "expected_answer": "A"},
        {"id": "question_001", "expected_answer": "A"},
        {"id": "question_001", "question": "Q"},
        {"id": 1, "question": "Q", "expected_answer": "A"},
        {"id": "question_001", "question": 123, "expected_answer": "A"},
        {"id": "question_001", "question": "Q", "expected_answer": None},
    ],
)
def test_flashcard_response_rejects_missing_or_non_string_required_fields(
    payload: dict[str, object],
) -> None:
    with pytest.raises(ValidationError):
        FlashcardResponse.model_validate(payload)


def test_random_flashcard_request_defaults_and_enforces_limit() -> None:
    default_req = RandomFlashcardRequest()
    assert default_req.excluded_ids == []

    with pytest.raises(ValidationError):
        RandomFlashcardRequest(excluded_ids=[f"q-{i}" for i in range(5_001)])


def test_paginated_flashcards_response_validates_items_and_metadata() -> None:
    page = PaginatedFlashcardsResponse.model_validate(
        {
            "items": [
                {
                    "id": "question_001",
                    "question": "Q1",
                    "expected_answer": "A1",
                }
            ],
            "page": 1,
            "page_size": 20,
            "total": 1,
            "total_pages": 1,
        }
    )
    assert len(page.items) == 1
    assert isinstance(page.items[0], FlashcardResponse)
    assert page.items[0].category == "Ogólne"
    assert page.page == 1
    assert page.page_size == 20
    assert page.total == 1
    assert page.total_pages == 1
