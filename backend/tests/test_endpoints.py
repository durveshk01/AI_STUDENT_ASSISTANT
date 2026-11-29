import json
from io import BytesIO
from types import SimpleNamespace

from fastapi.testclient import TestClient
from pgvector.sqlalchemy import Vector
import pytest
from sqlalchemy import create_engine
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api import chat, documents, flashcards, quizzes, study_plan, viva
from app.database.base import Base
from app.database.session import get_db
from app.document_processing.processor import chunk_text, extract_text_from_docx
from app.main import app
from app.models.document import Document
from app.models.document_chunk import DocumentChunk
from app.schemas.flashcard import GeneratedCard, GeneratedDeck
from app.schemas.quiz import GeneratedQuestion, GeneratedQuiz


@compiles(Vector, "sqlite")
def _compile_vector_sqlite(_type, _compiler, **_kw):
    return "TEXT"


class _FakeAIProvider:
    def get_embeddings(self, texts):
        return [[0.1] * 3072 for _ in texts]

    def generate_answer(self, prompt, context):
        return f"Answer based on: {context[:40]}"

    def generate_answer_stream_sync(self, prompt, context):
        yield "Hello "
        yield "from AI"

    async def generate_answer_stream(self, prompt, context):
        yield "Hello "
        yield "from AI"

    def generate_structured(self, prompt, context, response_schema):
        name = response_schema.__name__
        if name == "GeneratedQuiz":
            return GeneratedQuiz(
                questions=[
                    GeneratedQuestion(
                        question="What is 2+2?",
                        options=["3", "4", "5", "6"],
                        correct_answer=1,
                        explanation="2+2 equals 4.",
                        topic="Arithmetic",
                    ),
                    GeneratedQuestion(
                        question="What is 3+3?",
                        options=["5", "6", "7", "8"],
                        correct_answer=1,
                        explanation="3+3 equals 6.",
                        topic="Arithmetic",
                    ),
                ]
            )
        if name == "GeneratedDeck":
            return GeneratedDeck(
                cards=[
                    GeneratedCard(front="Term 1", back="Definition 1"),
                    GeneratedCard(front="Term 2", back="Definition 2"),
                ]
            )
        if name == "StudySchedule":
            return response_schema.model_validate(
                {
                    "schedule": [
                        {
                            "day": "Day 1",
                            "tasks": [
                                {"subject": "Math", "topic": "Algebra", "hours": 2.0}
                            ],
                        }
                    ]
                }
            )
        if name == "VivaAnswerResponse":
            return response_schema.model_validate(
                {
                    "evaluation": "Good explanation.",
                    "correctness_score": 88,
                    "missing_concepts": ["Edge cases"],
                    "next_question": "What about time complexity?",
                }
            )
        raise AssertionError(f"Unexpected schema {name}")


@pytest.fixture()
def api_client(tmp_path, monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    monkeypatch.setattr(documents, "UPLOAD_DIR", str(tmp_path))
    monkeypatch.setattr(chat, "SessionLocal", TestingSessionLocal)

    fake_provider = _FakeAIProvider()
    for mod in (chat, quizzes, flashcards, study_plan, viva):
        monkeypatch.setattr(mod, "get_ai_provider", lambda: fake_provider)
    monkeypatch.setattr("app.ai.factory.get_ai_provider", lambda: fake_provider)

    def fake_search(db, user_id, query, subject_id=None, document_id=None, top_k=5):
        q = db.query(DocumentChunk).filter(DocumentChunk.user_id == user_id)
        if subject_id:
            q = q.filter(DocumentChunk.subject_id == subject_id)
        if document_id:
            q = q.filter(DocumentChunk.document_id == document_id)
        return q.limit(top_k).all()

    for mod in (chat, quizzes, flashcards, viva):
        monkeypatch.setattr(mod, "semantic_search", fake_search)

    app.dependency_overrides[get_db] = override_get_db
    try:
        client = TestClient(app)
        yield client, TestingSessionLocal
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)


def test_full_user_workflow_and_no_trailing_slash_redirects(api_client):
    client, SessionLocal = api_client

    # Register with mixed-case email and verify login works case-insensitively
    reg = client.post(
        "/api/auth/register",
        json={"name": "Alice", "email": "Alice@Example.com", "password": "password123"},
    )
    assert reg.status_code == 200
    assert reg.json()["email"] == "alice@example.com"

    dup = client.post(
        "/api/auth/register",
        json={"name": "Alice2", "email": "alice@example.com", "password": "password123"},
    )
    assert dup.status_code == 400

    login = client.post(
        "/api/auth/login",
        data={"username": "ALICE@example.com", "password": "password123"},
    )
    assert login.status_code == 200
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Verify non-trailing-slash endpoints do not issue 307 redirects
    subjects_res = client.get("/api/subjects", headers=headers, follow_redirects=False)
    assert subjects_res.status_code == 200
    assert len(subjects_res.json()) == 5
    subject_id = subjects_res.json()[0]["id"]

    docs_res = client.get("/api/documents", headers=headers, follow_redirects=False)
    assert docs_res.status_code == 200

    analytics_res = client.get("/api/analytics", headers=headers, follow_redirects=False)
    assert analytics_res.status_code == 200

    # Create subject without trailing slash
    created_subj = client.post(
        "/api/subjects",
        headers=headers,
        json={"name": "Physics", "description": "Mechanics"},
        follow_redirects=False,
    )
    assert created_subj.status_code == 200
    custom_subject_id = created_subj.json()["id"]

    # Empty file upload is rejected with 400
    empty_upload = client.post(
        "/api/documents/upload",
        headers=headers,
        data={"subject_id": custom_subject_id},
        files={"file": ("empty.txt", BytesIO(b""), "text/plain")},
    )
    assert empty_upload.status_code == 400

    # Seed a completed document & chunk directly in DB for RAG workflows
    with SessionLocal() as db:
        me = client.get("/api/auth/me", headers=headers).json()
        doc = Document(
            filename="physics.txt",
            file_path="physics.txt",
            file_type="text/plain",
            file_size=42,
            status="completed",
            page_count=1,
            subject_id=custom_subject_id,
            user_id=me["id"],
        )
        db.add(doc)
        db.commit()
        db.refresh(doc)
        chunk = DocumentChunk(
            document_id=doc.id,
            user_id=me["id"],
            subject_id=custom_subject_id,
            page_number=1,
            chunk_index=0,
            text="Newton's second law states F = ma.",
            embedding=[0.1] * 3072,
        )
        db.add(chunk)
        db.commit()
        doc_id = doc.id

    # Summarize completed document
    summary_res = client.post(f"/api/documents/{doc_id}/summarize", headers=headers)
    assert summary_res.status_code == 200
    assert "Answer based on" in summary_res.json()["summary"]

    # Quiz generation + deduplicated submit + skipped question explanation
    quiz_res = client.post(
        "/api/quizzes/generate",
        headers=headers,
        json={"subject_id": custom_subject_id, "document_id": doc_id, "num_questions": 2, "difficulty": "Easy"},
    )
    assert quiz_res.status_code == 200
    quiz_data = quiz_res.json()
    q1_id = quiz_data["questions"][0]["id"]
    submit_res = client.post(
        f"/api/quizzes/{quiz_data['id']}/submit",
        headers=headers,
        json={
            "answers": [
                {"question_id": q1_id, "selected_option": 1},
                {"question_id": q1_id, "selected_option": 1},
            ]
        },
    )
    assert submit_res.status_code == 200
    result_data = submit_res.json()
    assert result_data["score"] == 1
    assert result_data["total_questions"] == 2
    assert len(result_data["explanations"]) == 2

    # Flashcard generation, listing, review, and deletion
    fc_res = client.post(
        "/api/flashcards/generate",
        headers=headers,
        json={"subject_id": custom_subject_id, "num_cards": 5},
    )
    assert fc_res.status_code == 200
    deck_id = fc_res.json()["id"]
    card_id = fc_res.json()["cards"][0]["id"]

    decks_list = client.get("/api/flashcards", headers=headers, follow_redirects=False)
    assert decks_list.status_code == 200
    assert len(decks_list.json()) == 1

    review_res = client.post(
        f"/api/flashcards/{card_id}/review",
        headers=headers,
        json={"quality": 5},
    )
    assert review_res.status_code == 200

    del_deck = client.delete(f"/api/flashcards/{deck_id}", headers=headers)
    assert del_deck.status_code == 200

    # Chat SSE stream + conversation history load
    chat_res = client.post(
        "/api/chat",
        headers=headers,
        json={"subject_id": custom_subject_id, "query": "What is F=ma?"},
        follow_redirects=False,
    )
    assert chat_res.status_code == 200
    assert "Hello " in chat_res.text
    assert "[DONE]" in chat_res.text

    convs_res = client.get("/api/chat/conversations", headers=headers)
    assert convs_res.status_code == 200
    conv_id = convs_res.json()[0]["id"]

    conv_detail = client.get(f"/api/chat/conversations/{conv_id}", headers=headers)
    assert conv_detail.status_code == 200
    msgs = conv_detail.json()["messages"]
    assert len(msgs) == 2
    assert msgs[1]["sources"][0]["document_name"] == "physics.txt"

    # Study plan + Viva
    plan_res = client.post(
        "/api/study-plan/generate",
        headers=headers,
        json={
            "exam_date": "2026-12-20",
            "subjects": ["Physics"],
            "available_hours_per_day": 2.0,
            "current_confidence": "Medium",
            "target_score": "90%",
        },
    )
    assert plan_res.status_code == 200
    assert len(plan_res.json()["plan"]["schedule"]) == 1

    viva_start = client.post(
        "/api/viva/start",
        headers=headers,
        json={"subject_id": custom_subject_id, "topic": "Newton's Laws"},
    )
    assert viva_start.status_code == 200

    viva_eval = client.post(
        "/api/viva/evaluate",
        headers=headers,
        json={
            "subject_id": custom_subject_id,
            "question": "Explain F=ma",
            "user_answer": "Force equals mass times acceleration.",
        },
    )
    assert viva_eval.status_code == 200
    assert viva_eval.json()["correctness_score"] == 88

    # Record study time & Viva score, then inspect rich analytics payload
    session_chat = client.post(
        "/api/analytics/sessions",
        headers=headers,
        json={"activity_type": "chat", "duration_seconds": 180, "subject_id": custom_subject_id},
        follow_redirects=False,
    )
    assert session_chat.status_code == 200

    session_viva = client.post(
        "/api/analytics/sessions",
        headers=headers,
        json={
            "activity_type": "viva",
            "duration_seconds": 120,
            "subject_id": custom_subject_id,
            "score": 88,
            "topic": "Newton's Laws",
        },
    )
    assert session_viva.status_code == 200

    rich_analytics = client.get("/api/analytics", headers=headers).json()
    assert rich_analytics["study_time_minutes"] == 5.0
    assert rich_analytics["quizzes_completed"] == 1
    assert rich_analytics["average_quiz_score"] == 50.0
    assert rich_analytics["total_conversations"] == 1
    assert rich_analytics["viva_sessions_completed"] == 1
    assert rich_analytics["average_viva_score"] == 88.0
    assert len(rich_analytics["quiz_history"]) == 1
    assert any(a["activity"] == "chat" and a["minutes"] == 3.0 for a in rich_analytics["activity_breakdown"])
    assert any(s["subject_name"] == "Physics" and s["study_minutes"] == 5.0 for s in rich_analytics["subject_breakdown"])

    # Delete custom subject cleans up dependent materials while preserving study time
    del_subj = client.delete(f"/api/subjects/{custom_subject_id}", headers=headers)
    assert del_subj.status_code == 200
    post_delete_analytics = client.get("/api/analytics", headers=headers).json()
    assert post_delete_analytics["study_time_minutes"] == 5.0

    # Demo login endpoint
    demo_res = client.post("/api/auth/demo-login")
    assert demo_res.status_code == 200
    assert "access_token" in demo_res.json()


def test_viva_rejects_foreign_subject(api_client):
    client, _ = api_client
    demo_res = client.post("/api/auth/demo-login")
    headers = {"Authorization": f"Bearer {demo_res.json()['access_token']}"}
    res = client.post(
        "/api/viva/start",
        headers=headers,
        json={"subject_id": "nonexistent", "topic": "Algebra"},
    )
    assert res.status_code == 404


def test_chunk_text_terminates_cleanly_on_final_chunk():
    chunks = chunk_text([{"page_number": 1, "text": "alpha beta gamma delta epsilon"}], chunk_size=12, overlap=4)
    assert len(chunks) >= 2
    assert chunks[-1]["text"].endswith("epsilon")


def test_extract_text_from_docx_rejects_invalid_archive(tmp_path):
    bad = tmp_path / "bad.docx"
    bad.write_bytes(b"not a zip")
    with pytest.raises(ValueError):
        extract_text_from_docx(str(bad))


def test_cors_headers_present_for_vercel_origin(api_client):
    client, _ = api_client
    res = client.options(
        "/api/auth/login",
        headers={
            "Origin": "https://ai-student-assistant-two.vercel.app",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") == "https://ai-student-assistant-two.vercel.app"


def test_settings_loads_gemini_generation_model():
    from app.core.config import Settings

    s = Settings(JWT_SECRET="a" * 40, GEMINI_GENERATION_MODEL="gemini-3.8-flash")
    assert s.GEMINI_GENERATION_MODEL == "gemini-3.8-flash"


def test_strip_json_fences():
    from app.ai.gemini_provider import _strip_json_fences

    assert _strip_json_fences('```json\n{"a": 1}\n```') == '{"a": 1}'
    assert _strip_json_fences('{"a": 1}') == '{"a": 1}'


def test_gemini_provider_falls_back_on_503_during_stream_and_structured(monkeypatch):
    from google.genai.errors import APIError
    from app.ai.gemini_provider import GeminiProvider

    provider = GeminiProvider(
        api_key="test-key",
        generation_model="gemini-3.8-flash",
        fallback_models=["gemini-3.5-flash", "gemini-3.1-flash-lite"],
    )

    attempted = []

    def fake_stream(*, model, contents, config):
        attempted.append(model)
        if model == "gemini-3.8-flash":
            raise APIError(503, {"error": {"code": 503, "message": "Overloaded"}}, None)
        return [SimpleNamespace(text="Fallback "), SimpleNamespace(text="works")]

    monkeypatch.setattr(provider.client.models, "generate_content_stream", fake_stream)
    chunks = list(provider.generate_answer_stream_sync("hi", "ctx"))
    assert chunks == ["Fallback ", "works"]
    assert attempted == ["gemini-3.8-flash", "gemini-3.5-flash"]

    structured_attempts = []

    def fake_generate(*, model, contents, config):
        structured_attempts.append(model)
        if model == "gemini-3.8-flash":
            raise APIError(503, {"error": {"code": 503, "message": "Overloaded"}}, None)
        return SimpleNamespace(
            text=json.dumps(
                {
                    "questions": [
                        {
                            "question": "Q1?",
                            "options": ["A", "B"],
                            "correct_answer": 0,
                            "explanation": "Exp",
                            "topic": "T",
                        }
                    ]
                }
            )
        )

    monkeypatch.setattr(provider.client.models, "generate_content", fake_generate)
    quiz = provider.generate_structured("q", "ctx", GeneratedQuiz)
    assert len(quiz.questions) == 1
    assert structured_attempts == ["gemini-3.8-flash", "gemini-3.5-flash"]


def test_gemini_provider_raises_friendly_message_when_all_models_503(monkeypatch):
    from google.genai.errors import APIError
    from app.ai.gemini_provider import GeminiProvider

    provider = GeminiProvider(
        api_key="test-key",
        generation_model="gemini-3.8-flash",
        fallback_models=["gemini-3.5-flash"],
    )

    def always_503(*, model, contents, config):
        raise APIError(503, {"error": {"code": 503, "message": "Overloaded"}}, None)

    monkeypatch.setattr(provider.client.models, "generate_content_stream", always_503)
    with pytest.raises(RuntimeError) as exc:
        list(provider.generate_answer_stream_sync("hi", "ctx"))
    assert "temporarily busy" in str(exc.value)


def test_study_session_rejects_foreign_subject_and_invalid_duration(api_client):
    client, _ = api_client
    demo_res = client.post("/api/auth/demo-login")
    headers = {"Authorization": f"Bearer {demo_res.json()['access_token']}"}

    foreign = client.post(
        "/api/analytics/sessions",
        headers=headers,
        json={"activity_type": "viva", "duration_seconds": 60, "subject_id": "missing-id"},
    )
    assert foreign.status_code == 404

    invalid = client.post(
        "/api/analytics/sessions",
        headers=headers,
        json={"activity_type": "chat", "duration_seconds": -5},
    )
    assert invalid.status_code == 422
