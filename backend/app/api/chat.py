from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload
from typing import List
import json

from app.database.session import get_db, SessionLocal
from app.models.chat import Conversation, Message
from app.models.user import User
from app.models.subject import Subject
from app.models.document import Document
from app.schemas.chat import ChatRequest, ConversationResponse, MessageResponse
from app.api.deps import get_current_user
from app.rag.search import semantic_search
from app.ai.factory import get_ai_provider

router = APIRouter()


def _parse_sources(raw_sources: str | None) -> list[dict] | None:
    if not raw_sources:
        return None
    try:
        parsed = json.loads(raw_sources)
        return parsed if isinstance(parsed, list) else None
    except (json.JSONDecodeError, TypeError):
        return None


def _serialize_conversation(conv: Conversation) -> dict:
    return {
        "id": conv.id,
        "title": conv.title,
        "subject_id": conv.subject_id,
        "created_at": conv.created_at,
        "updated_at": conv.updated_at,
        "messages": [
            {
                "id": msg.id,
                "role": msg.role,
                "content": msg.content,
                "sources": _parse_sources(msg.sources),
                "created_at": msg.created_at,
            }
            for msg in conv.messages
        ],
    }


@router.get("/conversations", response_model=List[ConversationResponse])
def get_conversations(subject_id: str | None = None, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    query = (
        db.query(Conversation)
        .options(selectinload(Conversation.messages))
        .filter(Conversation.user_id == current_user.id)
    )
    if subject_id:
        query = query.filter(Conversation.subject_id == subject_id)
    conversations = query.order_by(func.coalesce(Conversation.updated_at, Conversation.created_at).desc()).all()
    return [_serialize_conversation(conv) for conv in conversations]

@router.get("/conversations/{conversation_id}", response_model=ConversationResponse)
def get_conversation(conversation_id: str, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    conv = (
        db.query(Conversation)
        .options(selectinload(Conversation.messages))
        .filter(Conversation.id == conversation_id, Conversation.user_id == current_user.id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    return _serialize_conversation(conv)

# Changed from async to sync def so FastAPI runs it in a threadpool,
# avoiding event loop blocking from synchronous DB/AI calls.
@router.post("")
@router.post("/", include_in_schema=False)
def chat(request: ChatRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """
    Handles a chat query. If conversation_id is provided, appends to it.
    Uses RAG to find context and generates streaming response.
    """
    query_text = request.query.strip()
    if not query_text:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    subject_id = request.subject_id
    subject_name: str | None = None
    document_name: str | None = None
    document_status: str | None = None

    if subject_id:
        subject = db.query(Subject).filter(
            Subject.id == subject_id,
            Subject.user_id == current_user.id,
        ).first()
        if not subject:
            raise HTTPException(status_code=404, detail="Subject not found")
        subject_name = subject.name

    if request.document_id:
        document = db.query(Document).filter(
            Document.id == request.document_id,
            Document.user_id == current_user.id,
        ).first()
        if not document or (subject_id and document.subject_id != subject_id):
            raise HTTPException(status_code=404, detail="Document not found in this subject")
        subject_id = subject_id or document.subject_id
        document_name = document.filename
        document_status = document.status
        if not subject_name and document.subject:
            subject_name = document.subject.name

    conversation = None
    history_lines: list[str] = []
    if request.conversation_id:
        conversation = db.query(Conversation).filter(Conversation.id == request.conversation_id, Conversation.user_id == current_user.id).first()
        if not conversation:
            raise HTTPException(status_code=404, detail="Conversation not found")
        if subject_id is None:
            subject_id = conversation.subject_id
        for past in conversation.messages[-6:]:
            history_lines.append(f"{past.role.capitalize()}: {past.content}")
    else:
        title = query_text[:50]
        if len(query_text) > 50:
            title += "..."
        conversation = Conversation(
            title=title,
            user_id=current_user.id,
            subject_id=subject_id
        )
        db.add(conversation)
        db.commit()
        db.refresh(conversation)

    # Save user message and touch conversation timestamp
    user_msg = Message(
        conversation_id=conversation.id,
        role="user",
        content=query_text
    )
    conversation.updated_at = func.now()
    db.add(user_msg)
    db.commit()

    # Perform RAG and prepare AI provider before starting the SSE stream
    try:
        ai_provider = get_ai_provider()
        relevant_chunks = semantic_search(
            db=db,
            user_id=current_user.id,
            query=query_text,
            subject_id=subject_id,
            document_id=request.document_id,
            top_k=4
        )
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to retrieve study context: {exc}") from exc

    context_parts: list[str] = []
    scope_lines: list[str] = []
    if subject_name:
        scope_lines.append(f"Selected Subject: {subject_name}")
    if document_name:
        scope_lines.append(f"Selected Document: {document_name}")
        if document_status and document_status != "completed":
            scope_lines.append(
                f"Document Status: {document_status} (content extraction may not be finished yet)"
            )
    if scope_lines:
        context_parts.append("\n".join(scope_lines))
    if history_lines:
        context_parts.append("Recent conversation:\n" + "\n".join(history_lines))

    sources: list[dict] = []
    seen_sources: set[tuple[str, int | None]] = set()
    for chunk in relevant_chunks:
        doc_name = chunk.document.filename if chunk.document else "Document"
        context_parts.append(f"--- Document: {doc_name}, Page: {chunk.page_number} ---\n{chunk.text}")
        source_key = (chunk.document_id, chunk.page_number)
        if source_key not in seen_sources:
            seen_sources.add(source_key)
            sources.append({
                "document_id": chunk.document_id,
                "document_name": doc_name,
                "page_number": chunk.page_number
            })

    context_str = "\n\n".join(context_parts)

    # Capture conversation_id for the generator closure
    conv_id = conversation.id

    def response_generator():
        full_response = ""
        try:
            # Use synchronous streaming (runs in threadpool via sync def endpoint)
            for text_chunk in ai_provider.generate_answer_stream_sync(query_text, context_str):
                full_response += text_chunk
                # Yield data in SSE format
                yield f"data: {json.dumps({'content': text_chunk})}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'error': f'Failed to generate response: {exc}'})}\n\n"
            yield "data: [DONE]\n\n"
            return

        # Save assistant message using a properly managed session
        db_session = SessionLocal()
        try:
            sources_json = json.dumps(sources) if sources else None
            assistant_msg = Message(
                conversation_id=conv_id,
                role="assistant",
                content=full_response,
                sources=sources_json
            )
            db_session.add(assistant_msg)
            db_session.query(Conversation).filter(Conversation.id == conv_id).update(
                {Conversation.updated_at: func.now()},
                synchronize_session=False,
            )
            db_session.commit()
        except Exception as e:
            db_session.rollback()
            print(f"Error saving assistant message: {e}")
        finally:
            db_session.close()

        # Yield final sources
        yield f"data: {json.dumps({'sources': sources, 'conversation_id': conv_id})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(response_generator(), media_type="text/event-stream")
