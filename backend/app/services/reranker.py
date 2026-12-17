from functools import lru_cache

from langchain_core.documents import Document

from app.config import get_settings


@lru_cache
def get_reranker():
    """Loads the configured cross-encoder reranker once and caches it in memory."""
    s = get_settings()
    if s.reranker_provider == "none":
        return None
    if s.reranker_provider == "flashrank":
        try:
            from flashrank import Ranker
        except ImportError as exc:
            raise RuntimeError(
                "FlashRank reranker requires the flashrank package. Run: pip install flashrank"
            ) from exc

        cache_dir = s.data_dir / "reranker"
        cache_dir.mkdir(parents=True, exist_ok=True)
        return Ranker(model_name=s.reranker_model, cache_dir=str(cache_dir))
    raise ValueError(f"Unknown RERANKER_PROVIDER: {s.reranker_provider}")


def rerank_documents(query: str, docs: list[Document]) -> list[Document]:
    """Re-scores retrieved passages jointly with the query using a cross-encoder.
    Blocking; call from a worker thread."""
    if not docs:
        return []

    s = get_settings()
    if s.reranker_provider == "none":
        return docs

    ranker = get_reranker()
    if ranker is None:
        return docs

    from flashrank import RerankRequest

    passages = [{"id": idx, "text": doc.page_content} for idx, doc in enumerate(docs)]
    results = ranker.rerank(RerankRequest(query=query, passages=passages))

    reranked: list[Document] = []
    for item in results:
        score = float(item["score"])
        if score < s.reranker_min_score:
            continue
        doc = docs[int(item["id"])]
        doc.metadata["rerank_score"] = round(score, 4)
        reranked.append(doc)
    return reranked
