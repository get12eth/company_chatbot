import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.config import DEFAULT_JWT_SECRET, get_settings
from app.db import init_db, session_scope
from app.routers import auth, business, chat, documents, evals, feedback, members, public, transcribe

log = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_: FastAPI):
    s = get_settings()
    s.uploads_dir.mkdir(parents=True, exist_ok=True)
    init_db()  # fails fast with a connection error if PostgreSQL is not running
    if s.jwt_secret == DEFAULT_JWT_SECRET:
        log.warning("JWT_SECRET is the default value. Set a long random secret in .env before deploying.")
    yield


app = FastAPI(title="Business document chatbot", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

for r in (auth, business, members, documents, feedback, evals, transcribe, public, chat):
    app.include_router(r.router)


@app.get("/api/health")
def health():
    s = get_settings()
    return {
        "status": "ok",
        "llm": {"provider": s.llm_provider, "model": s.llm_model},
        "embeddings": {"provider": s.embedding_provider, "model": s.embedding_model, "dim": s.embedding_dim},
    }

@app.get("/api/ready")
def readiness(response: Response):
    s = get_settings()
    try:
        with session_scope() as db:
            db.execute(text("SELECT 1"))
        database_status = "ready"
    except (SQLAlchemyError, AssertionError) as exc:
        log.warning("Database readiness check failed: %s", exc)
        database_status = "unavailable"

    llm_configured = bool(s.llm_model.strip())
    embeddings_configured = bool(s.embedding_model.strip()) and s.embedding_dim > 0
    checks = {
        "database": database_status,
        "llm": "configured" if llm_configured else "misconfigured",
        "embeddings": "configured" if embeddings_configured else "misconfigured",
    }
    ready = database_status == "ready" and llm_configured and embeddings_configured
    if not ready:
        response.status_code = 503

    return {
        "status": "ready" if ready else "not_ready",
        "checks": checks,
        "llm": {"provider": s.llm_provider, "model": s.llm_model},
        "embeddings": {
            "provider": s.embedding_provider,
            "model": s.embedding_model,
            "dim": s.embedding_dim,
        },
        "note": "Model checks validate configuration only; they do not contact model servers.",
    }
