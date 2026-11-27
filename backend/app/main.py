from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.api.auth import router as auth_router
from app.database.base import Base
from app.database.session import engine
from app.core.config import settings
from sqlalchemy import text


def _ensure_embedding_dimension(conn) -> None:
    """Align existing PostgreSQL document_chunks.embedding column with Vector(3072)."""
    if conn.dialect.name != "postgresql":
        return

    row = conn.execute(
        text(
            """
            SELECT format_type(a.atttypid, a.atttypmod)
            FROM pg_attribute a
            JOIN pg_class c ON a.attrelid = c.oid
            JOIN pg_namespace n ON c.relnamespace = n.oid
            WHERE n.nspname = current_schema()
              AND c.relname = 'document_chunks'
              AND a.attname = 'embedding'
              AND NOT a.attisdropped
            """
        )
    ).first()
    if row and row[0] and row[0] != "vector(3072)":
        conn.execute(
            text(
                """
                UPDATE documents
                SET status = 'failed'
                WHERE id IN (SELECT DISTINCT document_id FROM document_chunks)
                """
            )
        )
        conn.execute(text("DELETE FROM document_chunks"))
        conn.execute(
            text("ALTER TABLE document_chunks ALTER COLUMN embedding TYPE vector(3072)")
        )


def initialize_database() -> None:
    """Prepare the required PostgreSQL extension and tables before serving requests."""
    with engine.connect() as conn:
        if conn.dialect.name == "postgresql":
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        _ensure_embedding_dimension(conn)
        conn.commit()
    Base.metadata.create_all(bind=engine)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    initialize_database()
    yield

app = FastAPI(
    title="AI-Powered Study Assistant API",
    description="API for the AI-Powered Study Assistant",
    version="1.0.0",
    lifespan=lifespan,
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    """Ensure unhandled exceptions still travel through CORSMiddleware with a JSON body."""
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error"},
    )

# CORS configuration
origins = [
    origin.strip().rstrip("/")
    for origin in settings.CORS_ORIGINS.split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"https://[a-zA-Z0-9-]+\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router, prefix="/api/auth", tags=["auth"])

from app.api.subjects import router as subjects_router
from app.api.documents import router as documents_router
from app.api.chat import router as chat_router
from app.api.quizzes import router as quizzes_router
from app.api.flashcards import router as flashcards_router
from app.api.analytics import router as analytics_router
from app.api.study_plan import router as study_plan_router
from app.api.viva import router as viva_router

app.include_router(subjects_router, prefix="/api/subjects", tags=["subjects"])
app.include_router(documents_router, prefix="/api/documents", tags=["documents"])
app.include_router(chat_router, prefix="/api/chat", tags=["chat"])
app.include_router(quizzes_router, prefix="/api/quizzes", tags=["quizzes"])
app.include_router(flashcards_router, prefix="/api/flashcards", tags=["flashcards"])
app.include_router(analytics_router, prefix="/api/analytics", tags=["analytics"])
app.include_router(study_plan_router, prefix="/api/study-plan", tags=["study-plan"])
app.include_router(viva_router, prefix="/api/viva", tags=["viva"])

@app.get("/")
def read_root():
    return {"message": "Welcome to the AI-Powered Study Assistant API"}
