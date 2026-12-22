# Business document chatbot

A company or department uploads its own documents, shapes how the assistant looks and talks, then shares one chat link. Staff or customers sign in on that link with a username and password and can only chat.

Stack: FastAPI, LangChain (LCEL), Ollama (`llama3.2` + `nomic-embed-text`), PostgreSQL with pgvector (accounts, settings and document vectors), React + TypeScript (Vite).

## Who can do what

| | Document manager | Chat user (member) |
|---|---|---|
| Sign in at | dashboard `http://localhost:5173/` | chat link `http://localhost:5173/#/chat/<slug>` |
| Upload and delete documents | yes | no (API returns 403) |
| Assistant identity and behaviour settings | yes | no |
| Add, remove, reset chat users | yes | no |
| Chat with the assistant | yes (Test chat tab) | yes |

Each business has its own settings, upload folder and document chunks (pgvector rows tied to the business). Chat users only ever see answers from their own business's documents.

## Run it

1. PostgreSQL (from this folder)
   ```
   docker compose up -d
   ```
   The compose file uses the `pgvector/pgvector:pg16` image. With your own PostgreSQL 14+, install the pgvector extension and set `DATABASE_URL` in `backend/.env`. The app runs `CREATE EXTENSION IF NOT EXISTS vector` on startup.
2. Models (one time)
   ```
   ollama pull llama3.2
   ollama pull nomic-embed-text
   ```
3. Backend (Python 3.10+)
   ```
   cd backend
   python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env        # then set JWT_SECRET to a long random value
   uvicorn app.main:app --reload --port 8000
   ```
   Tables are created on startup. If you ran an earlier version that used Chroma, re-upload your documents once; vectors now live in PostgreSQL.
4. Frontend
   ```
   cd frontend
   npm install
   npm run dev
   ```
   Open http://localhost:5173. Vite proxies `/api` to port 8000.

## Switching models

Everything is set in `backend/.env`. Restart uvicorn after editing it (`--reload` does not watch `.env`).

| Setting | Values | Notes |
|---|---|---|
| `LLM_PROVIDER` | `ollama` (default), `openai` | `openai` means any OpenAI-compatible server: LM Studio, vLLM, llama.cpp server, hosted APIs. Needs `pip install langchain-openai`. |
| `LLM_MODEL` | model name | For Ollama run `ollama pull <name>` first. |
| `LLM_BASE_URL`, `LLM_API_KEY` | | `openai` provider only. Local servers need a base URL like `http://localhost:1234/v1` and no key. |
| `EMBEDDING_PROVIDER` | `ollama` (default), `huggingface`, `openai` | `huggingface` runs sentence-transformers on this machine (`pip install langchain-huggingface sentence-transformers`, pulls in PyTorch). |
| `EMBEDDING_MODEL`, `EMBEDDING_DIM` | | `EMBEDDING_DIM` must equal the model's output size (nomic-embed-text 768, qwen3-embedding:0.6b 1024, bge-m3 1024). |

Changing the language model needs only a restart. Changing the embedding provider, model or size makes old vectors incompatible: set the new values, restart, then run `python -m app.reindex` from `backend/`. It re-embeds every document from the saved uploads and resizes the vector column when `EMBEDDING_DIM` changed. `GET /api/health` shows the active models.

To compare models fairly, keep 15 to 20 real questions with known answers from your own documents and run each candidate against them.

## Search and embeddings

- Chunks and their embeddings are stored in the `chunks` table (`vector` column). A question is embedded, then the top passages for that business are found by cosine similarity.
- Search is an exact scan within one business. That is fast at company-document scale and never misses a result. If one business grows to hundreds of thousands of chunks, add an HNSW index and enable pgvector's iterative scan so filtered queries still return enough rows.
- `nomic-embed-text` automatically gets the prefixes from its model card: `search_document: ` on chunks and `search_query: ` on questions. They are added only while embedding; stored text is unchanged. Override with `EMBEDDING_QUERY_PREFIX` / `EMBEDDING_DOCUMENT_PREFIX` (empty value turns them off), for example for other models.
- Changing the embedding model, its size (`EMBEDDING_DIM`) or the prefixes makes old vectors incompatible. Run `python -m app.reindex` from `backend/` to re-embed every document from the saved uploads. It resizes the vector column when the dimension changed.
- `MIN_SIMILARITY` (default 0) can drop weak matches so the "nothing relevant found" message appears more often. Tune it on your own documents.

## Flow

1. **Create the document manager account**: company or department name, username, password.
2. **Documents**: upload PDF, DOCX, TXT or MD files.
3. **Assistant**: 
   - Identity: company name, assistant name, colour, welcome message, up to 4 suggested questions (with live preview).
   - Behaviour: tone, reply language, answer rules, "nothing found" message, passages per answer, creativity, whether chat users see source documents.
   - Access: allow people to create their own chat account from the link.
4. **Members**: add chat users (username and password, with a generator and a copyable invitation), reset passwords, remove users.
5. **Copy chat link** and share it. Chat users sign in there, or create an account if you allowed it.
6. **Test chat** shows exactly what chat users get.

## API

Dashboard routes need a document manager token. `/api/chat` and `/api/session` accept any signed-in user of the business.

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | public | manager account; body `{username, password, business_name?}` |
| GET / DELETE | `/api/auth/me` | manager | current user / delete the business and all its data |
| GET / PUT | `/api/business` | manager | assistant settings |
| GET / POST | `/api/members` | manager | list / add chat user |
| PUT | `/api/members/{id}/password` | manager | reset password |
| DELETE | `/api/members/{id}` | manager | remove chat user |
| GET / POST | `/api/documents` | manager | list / upload (multipart `files`) |
| DELETE | `/api/documents/{doc_id}` | manager | remove a document |
| GET | `/api/public/{slug}` | public | branding for the chat sign-in screen |
| POST | `/api/public/{slug}/login`, `/register` | public | chat user sign-in / self sign-up (when allowed) |
| GET | `/api/session` | any user | who am I, plus branding |
| POST | `/api/chat` | any user | body `{message, history}`; NDJSON stream of `sources`, `token`, `done`, `error` |
| GET | `/api/health` | public | process liveness and configured model information |
| GET | `/api/ready` | public | database connectivity and model configuration readiness (503 when not ready) |

`/api/ready` checks the database with a lightweight query and verifies that model settings are present. It does not contact model servers; a `configured` model can still be offline.

## Layout

```
docker-compose.yml
backend/app/
  main.py, config.py, db.py (PostgreSQL models), schemas.py, auth.py
  routers/   auth  business  members  documents  public  chat
  services/  llm (model providers)  vectorstore (pgvector search)  ingestion  rag
  reindex.py  (python -m app.reindex)
frontend/src/
  App.tsx (hash router), api.ts, brand.ts, types.ts, styles.css
  components/  ManagerApp  AuthPage  AssistantSettings  MembersPanel
               DocumentsPanel  ShareLink  ChatApp  ChatWindow
```

## Notes

- Passwords are hashed with scrypt. Manager usernames are unique across the system; chat usernames are unique within a business.
- Sign-in attempts are throttled per IP and username (8 failures in 5 minutes). The counter lives in memory, so use Redis or your reverse proxy when you run several workers.
- Tokens are kept in `localStorage`, one per screen. Serve the app over HTTPS in production.
- Schema changes need a migration tool (Alembic). `create_all` only creates missing tables.
- Change models, chunk size or history length in `backend/.env`. Retrieval size and creativity are per business, in the Assistant tab.
- Deleting a business removes its vectors in the same database transaction (foreign key cascade); only the uploaded files are deleted from disk separately.
- Uploaded originals are kept in `DATA_DIR/uploads/<business_id>/` so `app.reindex` can rebuild vectors later.
- Scanned PDFs have no text layer and are rejected; run OCR first.


Going forward, whenever you change models in backend/app/db.py, generate a new migration with:

cd backend && venv/bin/alembic revision --autogenerate -m "describe change"