from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List, Optional
from pydantic import BaseModel, Field

from app.database.session import get_db
from app.models.document import Document
from app.models.subject import Subject
from app.models.user import User
from app.api.deps import get_current_user
from app.rag.search import semantic_search
from app.ai.factory import get_ai_provider

router = APIRouter()

class VivaStartRequest(BaseModel):
    subject_id: str
    document_id: Optional[str] = None
    topic: str = Field(min_length=1, max_length=200)

class VivaAnswerRequest(BaseModel):
    subject_id: str
    document_id: Optional[str] = None
    question: str = Field(min_length=1)
    user_answer: str = Field(min_length=1)

class VivaAnswerResponse(BaseModel):
    evaluation: str
    correctness_score: int = Field(ge=0, le=100)
    missing_concepts: List[str]
    next_question: str | None = None


def _verify_viva_scope(db: Session, user_id: str, subject_id: str, document_id: str | None) -> None:
    subject = db.query(Subject).filter(Subject.id == subject_id, Subject.user_id == user_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found")
    if document_id:
        document = (
            db.query(Document)
            .filter(
                Document.id == document_id,
                Document.subject_id == subject_id,
                Document.user_id == user_id,
            )
            .first()
        )
        if not document:
            raise HTTPException(status_code=404, detail="Document not found in this subject")


@router.post("/start")
def start_viva(request: VivaStartRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _verify_viva_scope(db, current_user.id, request.subject_id, request.document_id)
    chunks = semantic_search(db, current_user.id, request.topic, request.subject_id, request.document_id, top_k=5)
    context_str = "\n".join([c.text for c in chunks]) if chunks else ""
    
    try:
        ai_provider = get_ai_provider()
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    prompt = f"You are an interviewer conducting a viva. Based on the material, ask a single thought-provoking conceptual question about {request.topic} to start the viva. Ask only the question."
    
    try:
        question = ai_provider.generate_answer(prompt, context_str if context_str else f"General knowledge about {request.topic}")
        return {"question": question}
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to start viva: {e}")

@router.post("/evaluate", response_model=VivaAnswerResponse)
def evaluate_viva_answer(request: VivaAnswerRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _verify_viva_scope(db, current_user.id, request.subject_id, request.document_id)
    # Get context from documents for more accurate evaluation
    chunks = semantic_search(db, current_user.id, request.question, request.subject_id, request.document_id, top_k=5)
    context_str = "\n".join([c.text for c in chunks]) if chunks else ""
    
    try:
        ai_provider = get_ai_provider()
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    prompt = f"""
    Evaluate the student's answer to this question: "{request.question}"
    Student's Answer: "{request.user_answer}"
    
    Evaluate correctness, identify missing concepts, and provide a single follow-up question.
    """
    
    context = context_str if context_str else "You are a fair and strict examiner."
    
    try:
        result = ai_provider.generate_structured(prompt, context, VivaAnswerResponse)
        return result
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to evaluate answer: {e}")
