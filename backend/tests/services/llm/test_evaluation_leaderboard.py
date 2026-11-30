from collections.abc import Callable
from datetime import datetime, timezone

import pytest

from src.configs.settings import Settings
from src.models.evaluation import EvaluationRequest, LlmGrade, LlmSessionCreateRequest, Verdict
from src.services.llm.evaluation_service import EvaluationService
from tests.fakes.auth import DEFAULT_UID, make_user
from tests.fakes.firestore import FakeFirestoreDB
from tests.fakes.leaderboard import RecordingLeaderboard
from tests.fakes.llm import FakeFlashcards, FakeModel, MutableClock


@pytest.mark.anyio
async def test_evaluation_without_injected_user_service_updates_the_leaderboard(
    make_settings: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # main.py builds EvaluationService without a user_service, so this lazy path is the
    # production path: it must still push the new values into the leaderboard.
    db = FakeFirestoreDB(credits=100)
    monkeypatch.setattr("src.services.llm.evaluation_service.get_firestore", lambda: db)
    leaderboard = RecordingLeaderboard()
    model = FakeModel(LlmGrade(score=95, verdict=Verdict.CORRECT, explanation="Dobrze."))
    service = EvaluationService(
        make_settings(llm_api_key="env-key"),
        FakeFlashcards(),  # type: ignore[arg-type]
        leaderboard=leaderboard,  # type: ignore[arg-type]
        model_factory=lambda s, key: model.bind(s, key),  # type: ignore[arg-type]
        clock=MutableClock(datetime(2026, 1, 1, tzinfo=timezone.utc)),
    )
    user = make_user(DEFAULT_UID)
    session_id = service.create_session(user.uid, payload=LlmSessionCreateRequest())

    result = await service.evaluate(
        user,
        session_id,
        EvaluationRequest(question_id="card-1", user_answer="Paryż"),
    )

    assert leaderboard.updates == [
        (DEFAULT_UID, {"credits": 100 + result.credits_received, "correct": 1})
    ]
