<div align="center">

# Study Assistant — AI-Powered Learning & RAG Platform

**Upload course notes (`PDF`, `DOCX`, `TXT`), chat with cited AI answers and LaTeX math rendering, practice oral Viva exams, take adaptive MCQ quizzes, review spaced-repetition flashcards, plan exam schedules, and track study analytics.**

[![Live App](https://img.shields.io/badge/Live%20Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://ai-student-assistant-two.vercel.app)
[![API Docs](https://img.shields.io/badge/API%20Docs-FastAPI%20Swagger-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://ai-powered-student-assistant-api.onrender.com/docs)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![PostgreSQL pgvector](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
[![Google Gemini](https://img.shields.io/badge/AI-Google%20Gemini%20Flash-4285F4?style=for-the-badge&logo=google&logoColor=white)](https://ai.google.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)](LICENSE)

[**Launch Live App**](https://ai-student-assistant-two.vercel.app) · [**Interactive API Docs**](https://ai-powered-student-assistant-api.onrender.com/docs) · **One-Click Demo Workspace** (no signup required)

</div>

---

## Screenshots

| Landing & One-Click Demo | Study Workspace Dashboard |
| :---: | :---: |
| ![Landing Hero](docs/screenshots/landing-hero.png) | ![Dashboard](docs/screenshots/dashboard.png) |

| Streaming RAG Tutor + KaTeX & Page Citations | Oral Viva Examiner Mode |
| :---: | :---: |
| ![RAG Chat with KaTeX](docs/screenshots/rag-chat.png) | ![Viva Mode](docs/screenshots/viva-mode.png) |

| Live Analytics & Automatic Study Tracking |
| :---: |
| ![Analytics Dashboard](docs/screenshots/analytics.png) |

---

## Key Features & Engineering Highlights

- **Vector RAG Pipeline (`pgvector` + 3072-d Embeddings):** Uploads (`PDF` with `pdfplumber` + Tesseract OCR scan fallback, `DOCX`, `TXT`) are chunked with overlap, embedded via `gemini-embedding-001` (`3072` dimensions), stored in Supabase PostgreSQL, and queried by cosine similarity scoped strictly to the authenticated user's subject or document.
- **Multi-Model Gemini Failover:** Resilient AI provider wrapper ([`gemini_provider.py`](backend/app/ai/gemini_provider.py)) automatically retries transient errors and fails over across configured Gemini Flash models on `503`/`504`/`429`/`404` or HTTP timeouts before yielding streams or returning structured JSON.
- **Real-Time SSE Chat + KaTeX Math Rendering:** Streams responses token-by-token over Server-Sent Events with conversation memory, deduplicated source page badges, inline/block LaTeX math (`remark-math` + `rehype-katex`), and graceful error bubbles.
- **Viva / Oral Exam Mode (`/viva`):** Grounded conceptual questioning with `0–100` scoring, critique feedback, missing-concept tags, follow-up questions, plus optional browser Text-to-Speech read-aloud and Speech-to-Text voice answers.
- **Adaptive Quizzes & Spaced-Repetition Flashcards:** Generates structured Easy/Medium/Hard MCQ quizzes with full answer explanations and extracts flashcards supporting box-based SM-2-style review scheduling (`POST /api/flashcards/{card_id}/review`).
- **Personalized Exam Study Planner (`/planner`):** Builds day-by-day study schedules tailored to exam date, daily available hours, and current confidence levels.
- **Automatic Study-Time Telemetry & Recharts Analytics (`/analytics`):** Tracks active visible study intervals across workspace modules via `POST /api/analytics/sessions` (with `keepalive` flushing) and visualizes quiz score trends, activity durations, and per-subject course coverage.

---

## System Architecture

```mermaid
graph TD
    User["Student / Browser (Next.js 16 + Tailwind v4)"] -->|HTTPS REST & SSE| FE["Vercel Frontend"]
    User -->|Direct API Calls w/ JWT| API["Render FastAPI Backend"]
    API -->|Bcrypt + HS256 JWT| Auth["Auth & User Isolation"]
    API <-->|SQLAlchemy + 3072-d pgvector| DB[("Supabase PostgreSQL")]
    API <-->|Signed Uploads / Deletes| Storage[("Supabase Storage")]
    API --> Ingestion["PDF / OCR / DOCX Parser & Chunker"]
    API --> AI["AIProvider Abstraction (GeminiProvider + Failover)"]
    Ingestion -->|Chunks + Embeddings| DB
    AI -->|Streaming / Structured JSON| API
```

---

## API Surface Overview

| Domain | Endpoints |
| :--- | :--- |
| **Auth** | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/demo-login`, `GET /api/auth/me` |
| **Subjects** | `GET /api/subjects`, `POST /api/subjects`, `GET /api/subjects/{id}`, `DELETE /api/subjects/{id}` |
| **Documents** | `GET /api/documents`, `GET /api/documents/{id}`, `POST /api/documents/upload`, `POST /api/documents/{id}/summarize`, `POST /api/documents/{id}/retry`, `DELETE /api/documents/{id}` |
| **RAG Chat** | `POST /api/chat` *(SSE stream)*, `GET /api/chat/conversations`, `GET /api/chat/conversations/{id}` |
| **Quizzes** | `POST /api/quizzes/generate`, `POST /api/quizzes/{id}/submit` |
| **Flashcards** | `GET /api/flashcards`, `POST /api/flashcards/generate`, `POST /api/flashcards/{card_id}/review`, `DELETE /api/flashcards/{deck_id}` |
| **Viva Mode** | `POST /api/viva/start`, `POST /api/viva/evaluate` |
| **Study Plan** | `POST /api/study-plan/generate` |
| **Analytics** | `GET /api/analytics`, `POST /api/analytics/sessions` |

---

## Technology Stack

- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Recharts, `react-markdown`, `remark-math`, `rehype-katex`, `lucide-react`
- **Backend:** FastAPI, Python 3.12, Pydantic v2, SQLAlchemy, PostgreSQL + `pgvector`, Alembic, `pdfplumber`, `pytesseract`, `google-genai`
- **Infrastructure & Testing:** Supabase (PostgreSQL + Storage), Docker & Docker Compose, Render, Vercel, Pytest (`21` backend unit & workflow tests)

---

## Local Setup

1. **Clone the repository and configure environment variables:**
   ```bash
   git clone https://github.com/durveshk01/AI_STUDENT_ASSISTANT.git
   cd AI_STUDENT_ASSISTANT
   cp .env.example .env
   ```
   Set `GEMINI_API_KEY`, `JWT_SECRET` (`>= 32` random bytes), and Supabase Storage credentials if using cloud file persistence.

2. **Run the full stack with Docker Compose:**
   ```bash
   docker-compose up -d --build
   ```

3. **Or run services manually:**
   - **Backend:** `cd backend && pip install -r requirements.txt && uvicorn app.main:app --reload`
   - **Frontend:** `cd frontend && npm install && npm run dev`

4. **Run automated checks:**
   ```bash
   cd backend && pytest -v
   cd frontend && npm run lint && npx tsc --noEmit && npm run build
   ```
