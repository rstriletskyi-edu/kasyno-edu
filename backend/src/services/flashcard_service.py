import random

from firebase_admin.db import Reference

from src.models.flashcard import FlashcardResponse, PaginatedFlashcardsResponse
from src.services.firebase_service import get_realtime_db
from src.utils.exceptions import NoFlashcardsAvailableError

_INVALID_KEY_CHARS = ".$#[]/"


class FlashcardService:
    def __init__(self, questions_path: str) -> None:
        self._questions_path = questions_path

    def get_flashcard_ids(self) -> list[str]:
        snapshot = self._questions().get()
        if not isinstance(snapshot, dict):
            return []
        return [
            key
            for key, value in snapshot.items()
            if isinstance(key, str) and isinstance(value, dict) and _is_safe_key(key)
        ]

    def get_flashcard_by_id(self, flashcard_id: str) -> FlashcardResponse:
        if not _is_safe_key(flashcard_id):
            raise NoFlashcardsAvailableError()

        data = self._questions().child(flashcard_id).get()
        if not isinstance(data, dict):
            raise NoFlashcardsAvailableError()

        return _to_flashcard(flashcard_id, data)

    def get_random_flashcard(self, excluded_ids: list[str]) -> FlashcardResponse:
        excluded = set(excluded_ids)
        available_ids = [
            flashcard_id
            for flashcard_id in self.get_flashcard_ids()
            if flashcard_id not in excluded
        ]
        if not available_ids:
            raise NoFlashcardsAvailableError()

        return self.get_flashcard_by_id(random.choice(available_ids))

    def list_flashcards(
        self,
        page: int = 1,
        page_size: int = 20,
    ) -> PaginatedFlashcardsResponse:
        if page < 1:
            raise ValueError("page must be at least 1")
        if page_size < 1:
            raise ValueError("page_size must be at least 1")

        snapshot = self._questions().get()
        if not isinstance(snapshot, dict):
            return PaginatedFlashcardsResponse(
                items=[],
                page=page,
                page_size=page_size,
                total=0,
                total_pages=0,
            )

        entries: list[tuple[str, FlashcardResponse]] = []
        for key, value in snapshot.items():
            if not isinstance(key, str) or not _is_safe_key(key) or not isinstance(value, dict):
                continue
            card = _parse_flashcard(key, value)
            if card is not None:
                entries.append((key, card))

        entries.sort(key=lambda entry: (entry[1].id, entry[0]))
        cards = [card for _, card in entries]
        total = len(cards)
        total_pages = (total + page_size - 1) // page_size if total > 0 else 0
        start = (page - 1) * page_size
        return PaginatedFlashcardsResponse(
            items=cards[start : start + page_size],
            page=page,
            page_size=page_size,
            total=total,
            total_pages=total_pages,
        )

    def _questions(self) -> Reference:
        return get_realtime_db().child(self._questions_path)


def _is_safe_key(key: str) -> bool:
    return bool(key) and not any(char in key for char in _INVALID_KEY_CHARS)


def _parse_flashcard(key: str, data: dict[str, object]) -> FlashcardResponse | None:
    question = data.get("question")
    expected_answer = data.get("expected_answer")
    if not isinstance(question, str) or not question.strip():
        return None
    if not isinstance(expected_answer, str) or not expected_answer.strip():
        return None

    record_id = data.get("id")
    category = data.get("category")
    return FlashcardResponse(
        id=record_id if isinstance(record_id, str) and record_id.strip() else key,
        question=question,
        expected_answer=expected_answer,
        category=category if isinstance(category, str) and category.strip() else "Ogólne",
    )


def _to_flashcard(key: str, data: dict[str, object]) -> FlashcardResponse:
    card = _parse_flashcard(key, data)
    if card is None:
        raise NoFlashcardsAvailableError()
    return card
