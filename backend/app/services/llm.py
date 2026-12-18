import importlib
from functools import lru_cache

from langchain_core.embeddings import Embeddings
from langchain_core.language_models.chat_models import BaseChatModel

from app.config import get_settings


def _require(module: str, package: str):
    """Imports an optional provider package with a helpful message when it is missing."""
    try:
        return importlib.import_module(module)
    except ImportError as exc:
        raise RuntimeError(
            f"This provider needs an extra package. Run: pip install {package}"
        ) from exc


@lru_cache
def get_llm(temperature: float = 0.0, model: str | None = None) -> BaseChatModel:
    """The chat model for LLM_PROVIDER. Cached per (temperature, model)."""
    s = get_settings()
    model_name = model or s.llm_model
    if s.llm_provider == "ollama":
        from langchain_ollama import ChatOllama

        return ChatOllama(
            model=model_name,
            base_url=s.llm_base_url or s.ollama_base_url,
            temperature=temperature,
            num_ctx=s.ollama_num_ctx,
            keep_alive=s.ollama_keep_alive,
        )
    if s.llm_provider == "openai":
        ChatOpenAI = _require("langchain_openai", "langchain-openai").ChatOpenAI
        return ChatOpenAI(
            model=model_name,
            base_url=s.llm_base_url,  # None means the hosted OpenAI API
            api_key=s.llm_api_key or "not-needed",  # local servers ignore it
            temperature=temperature,
            streaming=True,
        )
    raise ValueError(f"Unknown LLM_PROVIDER: {s.llm_provider}")


class PrefixedEmbeddings(Embeddings):
    """Wraps any embedding model and adds the task prefix some models expect
    (nomic-embed-text: search_query / search_document). Prefixes are applied only while
    embedding; stored text stays clean."""

    def __init__(self, inner: Embeddings, query_prefix: str = "", document_prefix: str = ""):
        self.inner = inner
        self.query_prefix = query_prefix
        self.document_prefix = document_prefix

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self.inner.embed_documents([self.document_prefix + t for t in texts])

    def embed_query(self, text: str) -> list[float]:
        return self.inner.embed_query(self.query_prefix + text)

    async def aembed_documents(self, texts: list[str]) -> list[list[float]]:
        return await self.inner.aembed_documents([self.document_prefix + t for t in texts])

    async def aembed_query(self, text: str) -> list[float]:
        return await self.inner.aembed_query(self.query_prefix + text)


def _build_embeddings() -> Embeddings:
    s = get_settings()
    if s.embedding_provider == "ollama":
        from langchain_ollama import OllamaEmbeddings

        return OllamaEmbeddings(
            model=s.embedding_model, base_url=s.embedding_base_url or s.ollama_base_url
        )
    if s.embedding_provider == "huggingface":
        hf = _require("langchain_huggingface", "langchain-huggingface sentence-transformers")
        return hf.HuggingFaceEmbeddings(
            model_name=s.embedding_model,
            encode_kwargs={"normalize_embeddings": True},  # cosine search works best normalised
        )
    if s.embedding_provider == "openai":
        OpenAIEmbeddings = _require("langchain_openai", "langchain-openai").OpenAIEmbeddings
        return OpenAIEmbeddings(
            model=s.embedding_model,
            base_url=s.embedding_base_url,
            api_key=s.embedding_api_key or "not-needed",
            # Local OpenAI-compatible servers expect plain text, not pre-tokenised input.
            check_embedding_ctx_length=False,
        )
    raise ValueError(f"Unknown EMBEDDING_PROVIDER: {s.embedding_provider}")


@lru_cache
def get_embeddings() -> PrefixedEmbeddings:
    query_prefix, document_prefix = get_settings().embedding_prefixes()
    return PrefixedEmbeddings(_build_embeddings(), query_prefix, document_prefix)
