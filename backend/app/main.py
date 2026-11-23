import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import DEFAULT_JWT_SECRET, get_settings
from app.db import init_db
from app.routers import auth, business, chat, documents, members, public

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

for r in (auth, business, members, documents, public, chat):
    app.include_router(r.router)


@app.get("/api/health")
def health():
    s = get_settings()
    return {
        "status": "ok",
        "llm": {"provider": s.llm_provider, "model": s.llm_model},
        "embeddings": {"provider": s.embedding_provider, "model": s.embedding_model, "dim": s.embedding_dim},
    }
