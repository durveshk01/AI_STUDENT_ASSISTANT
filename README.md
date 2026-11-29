# AI-Powered Study Assistant

A full-stack AI study platform enabling students to upload course notes (`PDF`, `DOCX`, `TXT`), chat with an AI tutor via Retrieval-Augmented Generation (RAG) with page-level citations, generate adaptive quizzes and spaced-repetition flashcards, simulate oral Viva exams, build exam study plans, and track study analytics.

## Features

- **Authentication & Demo Workspace:** JWT authentication with isolated user workspaces plus one-click shared demo access.
- **Subject & Document Ingestion:** Upload PDF (with `pdfplumber` + Tesseract OCR fallback for scans), DOCX, and plain-text notes; background chunking, 3072-d Gemini vector indexing, one-click AI summarization, and cloud storage via Supabase Storage.
- **RAG AI Tutor (Streaming SSE + KaTeX):** Real-time Server-Sent Events chat grounded in subject/document context with source page citations and LaTeX mathematical formula rendering (`remark-math` + `rehype-katex`).
- **Auto Quiz Generator:** Generate Easy/Medium/Hard MCQ quizzes from uploaded materials with instant grading and per-question explanations.
- **Smart Flashcards:** Generate, browse, delete, and review AI-extracted flashcards with SM-2-style box intervals.
- **Viva / Oral Exam Mode (`/viva`):** Interactive conceptual viva examiner backed by RAG context with 0–100 scoring, missing-concept identification, follow-up questions, optional browser Text-to-Speech read-aloud, and optional Speech-to-Text dictation.
- **Personalized Study Planner (`/planner`):** Builds day-by-day preparation schedules from target exam dates, daily study capacity, and confidence levels.
- **Analytics & Study Time Tracking (`/analytics`):** Automatic active-tab study session tracking paired with interactive Recharts visualizations (quiz score trends, activity time breakdown, and per-subject course coverage).
- **Resilient AI Pipeline:** Multi-model Gemini Flash failover (`GEMINI_GENERATION_MODEL` -> backup Flash models) across capacity/timeout transients (`503`/`504`/`429`).

## Architecture

```mermaid
graph TD
    User -->|React / Next.js / Tailwind| Frontend(Next.js App Router on Vercel)
    Frontend -->|REST + SSE Streaming| Backend(FastAPI on Render)
    Backend -->|JWT + Bcrypt| Auth
    Backend <-->|SQLAlchemy + pgvector| DB[(Supabase PostgreSQL)]
    Backend <-->|Signed Uploads / Deletes| Storage[(Supabase Storage)]
    Backend --> RAG[RAG & Ingestion Pipeline]
    RAG --> DocProcessor[PDF/OCR/DOCX Parser & Chunker]
    RAG --> AIProvider[AIProvider Abstraction]
    AIProvider --> Gemini[GeminiProvider + Flash Failover]
    DocProcessor -->|Chunks & 3072-d Embeddings| DB
```

## Technology Stack

- **Frontend:** Next.js 16 (App Router, TypeScript), React 19, Tailwind CSS v4, Recharts, `react-markdown`, `remark-math`, `rehype-katex`, `lucide-react`.
- **Backend:** FastAPI, Python 3.12, Pydantic v2, SQLAlchemy, PostgreSQL + `pgvector`, Alembic, `pdfplumber`, `pytesseract`, `google-genai`.
- **Infrastructure & Storage:** Supabase (PostgreSQL + Storage), Docker & Docker Compose, Render (API), Vercel (Frontend).

## Local Setup

1. **Clone the repository and copy environment config:**
   ```bash
   cp .env.example .env
   ```
   Fill in `GEMINI_API_KEY`, `JWT_SECRET` (at least 32 random bytes), and Supabase credentials if using cloud storage.
2. **Run with Docker Compose:**
   ```bash
   docker-compose up -d --build
   ```
3. **Or run backend & frontend locally:**
   - Backend: `cd backend && uvicorn app.main:app --reload`
   - Frontend: `cd frontend && npm install && npm run dev`
4. **Access the App:**
   - Frontend: `http://localhost:3000`
   - Backend API Docs: `http://localhost:8000/docs`

## Repository Structure

- `/frontend`: Next.js web application (`/dashboard`, `/subjects`, `/documents`, `/chat`, `/quiz`, `/flashcards`, `/viva`, `/planner`, `/analytics`).
- `/backend`: FastAPI server (`app/api`, `app/models`, `app/schemas`, `app/ai`, `app/rag`, `app/document_processing`, `app/services`, `tests/`).
