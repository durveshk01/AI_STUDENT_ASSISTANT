from collections import defaultdict
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.database.session import get_db
from app.models.chat import Conversation
from app.models.document import Document
from app.models.flashcard import Flashcard, FlashcardDeck
from app.models.quiz import Quiz, QuizAttempt
from app.models.study_session import StudySession
from app.models.subject import Subject
from app.models.user import User

router = APIRouter()

ACTIVITY_LABELS = {
    "chat": "AI Chat",
    "quiz": "Quizzes",
    "flashcards": "Flashcards",
    "viva": "Viva Mode",
    "planner": "Study Planner",
    "subjects": "Notes & Subjects",
    "documents": "Document Review",
    "study": "General Study",
}


class StudySessionCreate(BaseModel):
    activity_type: Literal[
        "chat",
        "quiz",
        "flashcards",
        "viva",
        "planner",
        "subjects",
        "documents",
        "study",
    ] = "study"
    duration_seconds: int = Field(ge=0, le=14400)
    subject_id: Optional[str] = None
    score: Optional[float] = Field(default=None, ge=0, le=100)
    topic: Optional[str] = Field(default=None, max_length=200)


@router.post("/sessions")
@router.post("/sessions/", include_in_schema=False)
def record_study_session(
    payload: StudySessionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Persist an active study interval and optional Viva assessment score."""
    if payload.subject_id:
        subject = (
            db.query(Subject)
            .filter(Subject.id == payload.subject_id, Subject.user_id == current_user.id)
            .first()
        )
        if not subject:
            raise HTTPException(status_code=404, detail="Subject not found")

    session = StudySession(
        user_id=current_user.id,
        subject_id=payload.subject_id,
        activity_type=payload.activity_type,
        duration_seconds=payload.duration_seconds,
        score=payload.score,
        topic=payload.topic.strip() if payload.topic else None,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return {
        "id": session.id,
        "activity_type": session.activity_type,
        "duration_seconds": session.duration_seconds,
        "score": session.score,
    }


@router.get("")
@router.get("/", include_in_schema=False)
def get_analytics(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    subjects = db.query(Subject).filter(Subject.user_id == current_user.id).all()
    documents = db.query(Document).filter(Document.user_id == current_user.id).all()
    quizzes = db.query(Quiz).filter(Quiz.user_id == current_user.id).all()
    flashcard_counts_by_subject = dict(
        db.query(FlashcardDeck.subject_id, func.count(Flashcard.id))
        .join(Flashcard, Flashcard.deck_id == FlashcardDeck.id)
        .filter(FlashcardDeck.user_id == current_user.id)
        .group_by(FlashcardDeck.subject_id)
        .all()
    )
    total_flashcards = sum(flashcard_counts_by_subject.values())
    total_conversations = (
        db.query(Conversation).filter(Conversation.user_id == current_user.id).count()
    )
    attempts = (
        db.query(QuizAttempt)
        .filter(QuizAttempt.user_id == current_user.id)
        .order_by(QuizAttempt.completed_at.asc())
        .all()
    )
    sessions = (
        db.query(StudySession)
        .filter(StudySession.user_id == current_user.id)
        .order_by(StudySession.created_at.asc())
        .all()
    )

    quizzes_by_id = {quiz.id: quiz for quiz in quizzes}

    quizzes_completed = len(attempts)
    avg_score = 0.0
    quiz_history = []
    subject_quiz_scores: dict[str, list[float]] = defaultdict(list)

    if quizzes_completed > 0:
        valid_pcts = []
        for attempt in attempts:
            pct = round((attempt.score / attempt.total_questions) * 100, 1) if attempt.total_questions > 0 else 0.0
            if attempt.total_questions > 0:
                valid_pcts.append(pct)
            quiz = quizzes_by_id.get(attempt.quiz_id)
            if quiz:
                subject_quiz_scores[quiz.subject_id].append(pct)
            quiz_history.append(
                {
                    "title": quiz.title if quiz else "Quiz",
                    "score": attempt.score,
                    "total_questions": attempt.total_questions,
                    "percentage": pct,
                    "date": attempt.completed_at.isoformat() if attempt.completed_at else "",
                }
            )
        if valid_pcts:
            avg_score = sum(valid_pcts) / len(valid_pcts)

    total_seconds = sum(max(0, s.duration_seconds) for s in sessions)
    study_time_minutes = round(total_seconds / 60, 1)

    viva_scores = [s.score for s in sessions if s.activity_type == "viva" and s.score is not None]
    average_viva_score = round(sum(viva_scores) / len(viva_scores), 1) if viva_scores else 0.0

    activity_totals: dict[str, dict[str, float | int]] = {}
    subject_seconds: dict[str, int] = defaultdict(int)
    for s in sessions:
        entry = activity_totals.setdefault(s.activity_type, {"seconds": 0, "sessions": 0})
        entry["seconds"] += max(0, s.duration_seconds)
        entry["sessions"] += 1
        if s.subject_id:
            subject_seconds[s.subject_id] += max(0, s.duration_seconds)

    activity_breakdown = [
        {
            "activity": key,
            "label": ACTIVITY_LABELS.get(key, key.title()),
            "minutes": round(val["seconds"] / 60, 1),
            "sessions": val["sessions"],
        }
        for key, val in sorted(activity_totals.items(), key=lambda item: item[1]["seconds"], reverse=True)
    ]

    docs_per_subject: dict[str, int] = defaultdict(int)
    for doc in documents:
        docs_per_subject[doc.subject_id] += 1

    quizzes_per_subject: dict[str, int] = defaultdict(int)
    for quiz in quizzes:
        quizzes_per_subject[quiz.subject_id] += 1

    subject_breakdown = []
    for subj in subjects:
        scores = subject_quiz_scores.get(subj.id, [])
        subject_breakdown.append(
            {
                "subject_id": subj.id,
                "subject_name": subj.name,
                "documents_count": docs_per_subject.get(subj.id, 0),
                "quizzes_count": quizzes_per_subject.get(subj.id, 0),
                "flashcards_count": flashcard_counts_by_subject.get(subj.id, 0),
                "avg_quiz_score": round(sum(scores) / len(scores), 1) if scores else 0.0,
                "study_minutes": round(subject_seconds.get(subj.id, 0) / 60, 1),
            }
        )

    return {
        "total_subjects": len(subjects),
        "total_documents": len(documents),
        "quizzes_completed": quizzes_completed,
        "average_quiz_score": round(avg_score, 1),
        "study_time_minutes": study_time_minutes,
        "total_flashcards": total_flashcards,
        "total_conversations": total_conversations,
        "viva_sessions_completed": len(viva_scores),
        "average_viva_score": average_viva_score,
        "quiz_history": quiz_history,
        "subject_breakdown": subject_breakdown,
        "activity_breakdown": activity_breakdown,
    }
