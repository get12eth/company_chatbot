from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_JWT_SECRET = "change-me"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://rag:rag@localhost:5432/rag"

    # Language model. provider "ollama" talks to Ollama; "openai" talks to any OpenAI-compatible
    # server (LM Studio, vLLM, llama.cpp server, a hosted API) and needs `pip install langchain-openai`.
    llm_provider: Literal["ollama", "openai"] = "ollama"
    llm_model: str = "llama3.2"
    llm_base_url: str | None = None  # ollama: defaults to OLLAMA_BASE_URL
    llm_api_key: str | None = None  # openai: not needed for most local servers

    # Embedding model. "huggingface" runs sentence-transformers on this machine
    # (`pip install langchain-huggingface sentence-transformers`).
    embedding_provider: Literal["ollama", "huggingface", "openai"] = "ollama"
    embedding_model: str = "nomic-embed-text"
    embedding_base_url: str | None = None  # ollama: defaults to OLLAMA_BASE_URL
    embedding_api_key: str | None = None

    ollama_base_url: str = "http://localhost:11434"
    embedding_dim: int = 768
    # None = automatic: nomic-embed-text gets its documented task prefixes. "" turns prefixes off.
    embedding_query_prefix: str | None = None
    embedding_document_prefix: str | None = None
    min_similarity: float = 0.0

    data_dir: Path = Path("./data")
    chunk_size: int = 1000
    chunk_overlap: int = 150
    max_history_messages: int = 8
    max_upload_mb: int = 25

    jwt_secret: str = DEFAULT_JWT_SECRET
    jwt_expire_minutes: int = 60 * 24 * 7
    cors_origins: list[str] = ["http://localhost:5173"]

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
