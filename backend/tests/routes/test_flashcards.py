from collections.abc import Callable

from fastapi.testclient import TestClient
import pytest

from src.dependencies import get_flashcard_service
from src.services.flashcard_service import FlashcardService
from tests.fakes.realtime_db import FakeRealtimeRef


@pytest.fixture
def flashcard_client(
    make_client: Callable[..., TestClient],
    monkeypatch: pytest.MonkeyPatch,
) -> Callable[[dict[str, object] | None], TestClient]:
    def _open(questions_data: dict[str, object] | None) -> TestClient:
        root = FakeRealtimeRef({"questions": questions_data})
        monkeypatch.setattr("src.services.flashcard_service.get_realtime_db", lambda: root)
        service = FlashcardService("questions")
        return make_client(dependency_overrides={get_flashcard_service: lambda: service})

    return _open


def test_get_random_flashcard_accepts_default_body_and_excluded_ids(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
) -> None:
    client = flashcard_client(
        {
            "card-1": {"question": "Q1", "expected_answer": "A1", "category": "Historia"},
            "card-2": {"question": "Q2", "expected_answer": "A2"},
        }
    )

    default_res = client.post("/api/flashcards/random")
    assert default_res.status_code == 200
    assert default_res.json()["id"] in {"card-1", "card-2"}

    filtered_res = client.post("/api/flashcards/random", json={"excluded_ids": ["card-1"]})
    assert filtered_res.status_code == 200
    assert filtered_res.json() == {
        "id": "card-2",
        "question": "Q2",
        "expected_answer": "A2",
        "category": "Ogólne",
    }


def test_get_random_flashcard_returns_404_when_exhausted_and_422_on_oversized_list(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
) -> None:
    client = flashcard_client({"card-1": {"question": "Q1", "expected_answer": "A1"}})

    exhausted = client.post("/api/flashcards/random", json={"excluded_ids": ["card-1"]})
    assert exhausted.status_code == 404
    assert exhausted.json() == {"detail": "No available flashcards"}

    too_many = client.post(
        "/api/flashcards/random",
        json={"excluded_ids": [f"id-{i}" for i in range(5001)]},
    )
    assert too_many.status_code == 422


def test_get_concrete_flashcard_returns_card_or_404(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
) -> None:
    client = flashcard_client(
        {"card-1": {"question": "Q1", "expected_answer": "A1", "category": "Geografia"}}
    )

    found = client.get("/api/flashcards/card-1")
    assert found.status_code == 200
    assert found.json() == {
        "id": "card-1",
        "question": "Q1",
        "expected_answer": "A1",
        "category": "Geografia",
    }

    assert client.get("/api/flashcards/missing").status_code == 404
    assert client.get("/api/flashcards/bad.key").status_code == 404


def test_list_flashcards_returns_sorted_paginated_cards_and_skips_malformed(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
) -> None:
    client = flashcard_client(
        {
            "card-3": {"question": "Q3", "expected_answer": "A3", "category": "Historia"},
            "bad.key": {"question": "Bad", "expected_answer": "Bad"},
            "malformed": {"question": "   ", "expected_answer": "A"},
            "not-a-dict": "nope",
            "card-1": {"question": "Q1", "expected_answer": "A1"},
            "card-2": {"question": "Q2", "expected_answer": "A2", "category": "Matematyka"},
        }
    )

    res = client.get("/api/flashcards")
    assert res.status_code == 200
    assert res.json() == {
        "items": [
            {
                "id": "card-1",
                "question": "Q1",
                "expected_answer": "A1",
                "category": "Ogólne",
            },
            {
                "id": "card-2",
                "question": "Q2",
                "expected_answer": "A2",
                "category": "Matematyka",
            },
            {
                "id": "card-3",
                "question": "Q3",
                "expected_answer": "A3",
                "category": "Historia",
            },
        ],
        "page": 1,
        "page_size": 20,
        "total": 3,
        "total_pages": 1,
    }


def test_list_flashcards_paginates_slices_and_handles_out_of_range_pages(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
) -> None:
    client = flashcard_client(
        {
            f"card-{i}": {"question": f"Q{i}", "expected_answer": f"A{i}"}
            for i in range(5, 0, -1)
        }
    )

    page1 = client.get("/api/flashcards?page=1&page_size=2")
    assert page1.status_code == 200
    assert [item["id"] for item in page1.json()["items"]] == ["card-1", "card-2"]
    assert page1.json()["total"] == 5
    assert page1.json()["total_pages"] == 3

    page2 = client.get("/api/flashcards?page=2&page_size=2")
    assert page2.status_code == 200
    assert [item["id"] for item in page2.json()["items"]] == ["card-3", "card-4"]

    page3 = client.get("/api/flashcards?page=3&page_size=2")
    assert page3.status_code == 200
    assert [item["id"] for item in page3.json()["items"]] == ["card-5"]

    page4 = client.get("/api/flashcards?page=4&page_size=2")
    assert page4.status_code == 200
    assert page4.json() == {
        "items": [],
        "page": 4,
        "page_size": 2,
        "total": 5,
        "total_pages": 3,
    }


@pytest.mark.parametrize("questions_data", [None, {}])
def test_list_flashcards_returns_empty_200_when_no_cards_exist(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
    questions_data: dict[str, object] | None,
) -> None:
    client = flashcard_client(questions_data)

    res = client.get("/api/flashcards")
    assert res.status_code == 200
    assert res.json() == {
        "items": [],
        "page": 1,
        "page_size": 20,
        "total": 0,
        "total_pages": 0,
    }


@pytest.mark.parametrize(
    "query",
    [
        "page=0",
        "page=-1",
        "page=abc",
        "page_size=0",
        "page_size=-1",
        "page_size=101",
        "page_size=abc",
    ],
)
def test_list_flashcards_rejects_invalid_query_params_with_422(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
    query: str,
) -> None:
    client = flashcard_client({})

    res = client.get(f"/api/flashcards?{query}")
    assert res.status_code == 422


def test_flashcard_routes_round_trip_when_key_matches_id_and_404_on_key_id_mismatch(
    flashcard_client: Callable[[dict[str, object] | None], TestClient],
) -> None:
    matching_client = flashcard_client(
        {
            "question_001": {"id": "question_001", "question": "Q1", "expected_answer": "A1"},
            "question_002": {"question": "Q2", "expected_answer": "A2"},
        }
    )

    listed = matching_client.get("/api/flashcards")
    assert listed.status_code == 200
    for item in listed.json()["items"]:
        fetched = matching_client.get(f"/api/flashcards/{item['id']}")
        assert fetched.status_code == 200
        assert fetched.json() == item

    seen: list[str] = []
    for _ in range(2):
        random_res = matching_client.post("/api/flashcards/random", json={"excluded_ids": seen})
        assert random_res.status_code == 200
        card = random_res.json()
        fetched = matching_client.get(f"/api/flashcards/{card['id']}")
        assert fetched.status_code == 200
        assert fetched.json() == card
        seen.append(card["id"])

    assert set(seen) == {"question_001", "question_002"}
    exhausted = matching_client.post("/api/flashcards/random", json={"excluded_ids": seen})
    assert exhausted.status_code == 404
    assert exhausted.json() == {"detail": "No available flashcards"}

    mismatched_client = flashcard_client(
        {
            "question_005": {"id": "5", "question": "Q5", "expected_answer": "A5"},
        }
    )
    random_mismatched = mismatched_client.post("/api/flashcards/random")
    assert random_mismatched.status_code == 200
    assert random_mismatched.json()["id"] == "5"
    assert mismatched_client.get("/api/flashcards/question_005").status_code == 200
    assert mismatched_client.get("/api/flashcards/5").status_code == 404
