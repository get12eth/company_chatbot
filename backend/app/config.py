from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_JWT_SECRET = "ELKmMyLozJ6GaysZHWlsVoQhCGGfDA3zWXEF0SJARvtfmLwfqMkVUcfysDD6DQ7X"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://rag:rag@localhost:5432/rag"

    # Language model. provider "ollama" talks to Ollama; "openai" talks to any OpenAI-compatible
    # server (LM Studio, vLLM, llama.cpp server, a hosted API) and needs `pip install langchain-openai`.
    llm_provider: Literal["ollama", "openai"] = "ollama"
    llm_model: str = "llama3.2:latest"
    # Optional smaller/faster model just for rewriting follow-up questions (defaults to llm_model).
    contextualize_llm_model: str | None = None
    llm_base_url: str | None = None  # ollama: defaults to OLLAMA_BASE_URL
    llm_api_key: str | None = None  # openai: not needed for most local servers

    #Embedding model. "huggingface" runs sentence-transformers on this machine
    # (`pip install langchain-huggingface sentence-transformers`).
    embedding_provider: Literal["ollama", "huggingface", "openai"] = "ollama"
    embedding_model: str = "nomic-embed-text"
    embedding_base_url: str | None = None  # ollama: defaults to OLLAMA_BASE_URL
    embedding_api_key: str | None = None

    ollama_base_url: str = "http://localhost:11434"
    ollama_num_ctx: int = 2048 #8192
    ollama_keep_alive: str = "60m"
    embedding_dim: int = 768
    # None = automatic: nomic-embed-text gets its documented task prefixes. "" turns prefixes off.
    embedding_query_prefix: str | None = None
    embedding_document_prefix: str | None = None
    min_similarity: float = 0.4

    # Cross-encoder reranker (retrieve more candidates, keep best top_k).
    # "flashrank" runs a fast ONNX cross-encoder on CPU; "none" disables reranking.
    reranker_provider: Literal["none", "flashrank"] = "flashrank"
    reranker_model: str = "ms-marco-MiniLM-L-12-v2"
    reranker_candidates: int = 12
    reranker_min_score: float = 0.0

    # In-memory LRU/TTL caches (set size or TTL to 0 to disable).
    embedding_cache_size: int = 512
    embedding_cache_ttl_seconds: int = 3600
    answer_cache_size: int = 256
    answer_cache_ttl_seconds: int = 600

    # Per-user / per-IP rate limiting on /api/chat (set requests to 0 to disable).
    chat_rate_limit_requests: int = 5
    chat_rate_limit_window_seconds: int = 60

    # Speech-to-text (voice input): faster-whisper (local) | openai (OpenAI/Groq Whisper API) | none
    stt_provider: Literal["faster-whisper", "openai", "none"] = "faster-whisper"
    stt_model: str = "base"
    stt_base_url: str | None = None
    stt_api_key: str | None = None
    stt_device: str = "cpu"
    stt_compute_type: str = "int8"
    stt_language: str | None = None

    data_dir: Path = Path("./data")
    chunk_size: int = 600
    chunk_overlap: int = 100
    max_history_messages: int = 4 #12
    max_upload_mb: int = 25

    jwt_secret: str = DEFAULT_JWT_SECRET
    jwt_expire_minutes: int = 60 * 24 * 7
    cors_origins: list[str] = ["http://localhost:5173"]

    # Gmail SMTP for email verification and password reset
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_from_name: str = "Assistant"
    app_base_url: str = "http://localhost:5173"

    def embedding_prefixes(self) -> tuple[str, str]:
        """(query prefix, document prefix). Nomic's model card asks for these task prefixes."""
        # Matches "nomic-embed-text" and Hugging Face names like "nomic-ai/nomic-embed-text-v1.5".
        auto = "nomic-embed-text" in self.embedding_model
        query = self.embedding_query_prefix
        doc = self.embedding_document_prefix
        if query is None:
            query = "search_query: " if auto else ""
        if doc is None:
            doc = "search_document: " if auto else ""
        return query, doc

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"


@lru_cache
def get_settings() -> Settings:
    return Settings()
