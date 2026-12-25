#Business Document Chatbot

A multi-tenant RAG chatbot platform where each company or department uploads its own documents, customizes the assistant's branding and behavior, and shares a single chat link (or embeds a widget) for staff or customers.


**Stack:** FastAPI, LangChain, Ollama (`llama3.2` + `nomic-embed-text` by default, or OpenAI-compatible / HuggingFace), PostgreSQL + `pgvector` (hybrid vector + full-text search), FlashRank cross-encoder reranking, Alembic, React + TypeScript (Vite).

---

##Features

- **Multi-format & URL ingestion:** PDF (with `pymupdf4llm` layout/table extraction and automatic RapidOCR fallback for scanned PDFs), DOCX, TXT, Markdown, CSV, Excel (`.xlsx`), PowerPoint (`.pptx`), and web URLs.

- **Hybrid RAG pipeline:** Combines `pgvector` HNSW cosine similarity with PostgreSQL `tsvector` GIN full-text search via Reciprocal Rank Fusion (RRF), multi-document diversity, and FlashRank cross-encoder reranking.

- **Performance & caching:** In-memory LRU/TTL caching for query embeddings and single-turn RAG answers, non-blocking async chat persistence, and per-user/per-IP rate limiting on `/api/chat`.

- **Chat experience:** Streaming NDJSON responses, auto-generated conversation titles, chat search, pin/rename/delete/export conversations, voice input, dark/light theme toggle, source preview drawer, suggested follow-up questions, and thumbs up/down feedback.

- **Manager portal:** Documents, Assistant settings, Members, Feedback & unanswered-question analytics, **Evaluation Dashboard** (20–50 Q&A regression test suite), Test chat, and an embeddable website widget (`frontend/public/widget.js`).
- **Auth & security:** scrypt password hashing, JWT auth, one-time recovery codes for self-service password reset, login brute-force throttling, and strict per-business data isolation.

---

##Roles & Access

| Capability | Document Manager | Chat User (Member) |
|---|---|---|
| Sign-in URL | `http://localhost:5173/` | `http://localhost:5173/#/chat/<slug>` |
| Upload / delete documents & ingest URLs | Yes | No (`403`) |
| Configure assistant branding & behavior | Yes | No |
| View & remove chat members | Yes | No |
| View feedback & run Evaluation suite | Yes | No |
| Chat with the assistant | Yes (`Test chat` tab) | Yes |

---

##Quick Start

###1. PostgreSQL (`pgvector`)
```bash
docker compose up -d
```
Uses `pgvector/pgvector:pg16`. If using your own PostgreSQL 14+, install `pgvector` and set `DATABASE_URL` in `backend/.env`.

###2. Ollama Models (one time)
```bash
ollama pull llama3.2
ollama pull nomic-embed-text
```

### 3. Backend (Python 3.10+)
```bash
cd backend
python -m venv venv && source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                             # set JWT_SECRET to a long random string
uvicorn app.main:app --reload --port 8000
```
Database tables and Alembic migrations run automatically on startup.

### 4. Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api` to `http://localhost:8000`.

---

## Switching Models & Reindexing

Configure models in `backend/.env` and restart `uvicorn`:

| Setting | Values | Notes |
|---|---|---|
| `LLM_PROVIDER` | `ollama` (default), `openai` | `openai` supports any OpenAI-compatible API (LM Studio, vLLM, hosted APIs). Requires `langchain-openai`. |
| `LLM_MODEL` | model name | Run `ollama pull <name>` first for Ollama. |
| `LLM_BASE_URL`, `LLM_API_KEY` | URL / key | Used when `LLM_PROVIDER=openai`. |
| `EMBEDDING_PROVIDER` | `ollama` (default), `huggingface`, `openai` | `huggingface` runs local `sentence-transformers`. |
| `EMBEDDING_MODEL`, `EMBEDDING_DIM` | model / int | `EMBEDDING_DIM` must match the model output size (`nomic-embed-text`: `768`, `bge-m3`: `1024`). |

- Changing the LLM only requires a restart.
- Changing the embedding model, dimension, or prefixes requires reindexing existing uploads:
  ```bash
  cd backend && venv/bin/python -m app.reindex
  ```
- Use the **Evaluation** tab in the manager portal to run your Q&A regression suite before and after model, chunk-size, or prompt changes.

---

##Database Migrations (Alembic)

Schema migrations live in `backend/alembic/versions/` and are applied automatically on startup. When modifying models in `backend/app/db.py`, generate a new migration:

```bash
cd backend && venv/bin/alembic revision --autogenerate -m "describe change"
```

---

##API Overview

Manager routes require a manager JWT. `/api/chat`, `/api/conversations`, `/api/feedback`, and `/api/session` accept any signed-in user of the business.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/auth/register`, `/api/auth/login`, `/api/auth/reset-password` | Public | Manager auth & recovery-code password reset |
| `GET / DELETE` | `/api/auth/me` | Manager | Current manager / delete business and all data |
| `GET / PUT` | `/api/business` | Manager | Assistant branding, behavior & retrieval settings |
| `GET / DELETE` | `/api/members`, `/api/members/{id}` | Manager | List / remove chat users |
| `GET / POST / DELETE` | `/api/documents`, `/api/documents/url`, `/api/documents/{doc_id}` | Manager | List, upload files, ingest URL, delete document |
| `GET / POST / DELETE` | `/api/evals`, `/api/evals/{id}`, `/api/evals/run` | Manager | Manage & run Q&A evaluation suite |
| `GET / POST / DELETE` | `/api/feedback`, `/api/feedback/{id}` | User / Manager | Submit ratings; manager reviews feedback & unanswered queries |
| `GET / POST / PATCH / DELETE` | `/api/conversations` | Any user | Manage chat threads (create, rename, pin, delete) |
| `GET / POST` | `/api/public/{slug}`, `/login`, `/register`, `/reset-password` | Public | Chat branding, member sign-in, self sign-up & password reset |
| `GET` | `/api/session` | Any user | Current user and workspace branding |
| `POST` | `/api/chat` | Any user | Streaming NDJSON RAG chat (`sources`, `token`, `followups`, `done`, `error`) |
| `GET` | `/api/health`, `/api/ready` | Public | Liveness, active models, and DB readiness (`503` if down) |

---

## Project Layout

```text
docker-compose.yml
backend/
  alembic/             # Alembic migrations (0001_initial_schema, 0002_eval_cases)
  app/
    main.py            # FastAPI app, startup migrations, router registration
    config.py          # Environment settings
    db.py              # SQLAlchemy models & pgvector/tsvector setup
    schemas.py         # Pydantic request/response schemas
    auth.py            # JWT, scrypt hashing, login & chat rate limiting
    reindex.py         # CLI to re-embed all documents (python -m app.reindex)
    routers/           # auth, business, members, documents, public, chat, conversations, feedback, evals
    services/          # llm, vectorstore, reranker, ingestion, rag, cache
frontend/
  public/widget.js     # Embeddable chat widget script
  src/
    App.tsx, api.ts, brand.ts, types.ts, styles.css
    components/        # ManagerApp, AuthPage, AssistantSettings, DocumentsPanel,
                       # MembersPanel, FeedbackPanel, EvalPanel, ShareLink,
                       # ChatApp, ConversationChat, ChatWindow
```

---

## Production Deployment (Nginx + Docker)

1. Build the frontend bundle:
   ```bash
   cd frontend && npm run build
   ```
2. Start PostgreSQL, FastAPI backend, and Nginx reverse proxy:
   ```bash
   docker compose --profile prod up -d --build
   ```
   To load-balance across multiple backend workers:
   ```bash
   docker compose --profile prod up -d --scale backend=2
   ```
3. **HTTPS / TLS:** Place `fullchain.pem` and `privkey.pem` in `nginx/ssl/`, then uncomment the `return 301` redirect and the `443 ssl http2` server block in `nginx/nginx.conf` and reload Nginx.

What `nginx/nginx.conf` + `nginx/locations.conf` configure:
- **Single entry point:** Serves `frontend/dist/` + `/widget.js` and proxies `/api/*` to FastAPI.
- **Unbuffered streaming:** Disables proxy buffering on `/api/chat` for real-time NDJSON tokens and raises read timeouts for `/api/documents` OCR and `/api/evals/run`.
- **Upload limits & rate limiting:** `client_max_body_size 30m` on `/api/documents` and edge `limit_req` zones for auth, chat, and general API traffic.
- **Load balancing:** `least_conn` upstream across scaled `backend` replicas.

---

##Production Notes

- Serve over HTTPS in production (auth tokens are stored in `localStorage`).
- Login throttling and `/api/chat` rate limits are stored in memory; use Redis or a reverse proxy when running multiple backend workers.
- Uploaded originals are stored in `DATA_DIR/uploads/<business_id>/` so `python -m app.reindex` can rebuild vectors cleanly.
- Deleting a business cascades to all database records and vectors in one transaction and removes uploaded files from disk.
