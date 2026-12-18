import re
from typing import Any

from langchain_core.documents import Document
from sqlalchemy import select, text

from app.config import get_settings
from app.db import Chunk, session_scope
from app.services.cache import get_embedding_cache, normalize_question
from app.services.llm import get_embeddings
from app.services.reranker import rerank_documents

RRF_K = 60

# Common filler words stripped from the OR-based full-text query so natural-language
# questions don't match unrelated passages on words like "what", "is", or "the".
_FTS_STOPWORDS = frozenset(
    {
        "a", "about", "an", "and", "are", "as", "at", "be", "been", "being", "but",
        "by", "can", "could", "did", "do", "does", "explain", "for", "from", "give",
        "had", "has", "have", "he", "her", "him", "his", "how", "i", "if", "in",
        "into", "is", "me", "might", "my", "of", "on", "or", "our", "please",
        "shall", "she", "should", "show", "tell", "that", "the", "their", "them",
        "then", "these", "they", "this", "those", "to", "us", "was", "we", "were",
        "what", "when", "where", "which", "who", "why", "will", "with", "would",
        "you", "your",
    }
)

_FTS_SQL = text(
    """
    WITH q AS (
        SELECT replace(plainto_tsquery('simple', :fts_text)::text, ' & ', ' | ')::tsquery AS tsq
    )
    SELECT c.id, c.doc_id, c.content, c.filename, c.page, c.chunk_index,
           ts_rank_cd(c.content_tsv, q.tsq, 1) AS rank
    FROM chunks c, q
    WHERE c.business_id = :business_id
      AND c.content_tsv @@ q.tsq
    ORDER BY rank DESC
    LIMIT :limit
    """
)


def _fts_query_text(query: str) -> str:
    tokens = re.findall(r"[\w-]+", query.lower())
    filtered = [t for t in tokens if t not in _FTS_STOPWORDS]
    return " ".join(filtered)


def check_dimension(vector: list[float]) -> None:
    expected = get_settings().embedding_dim
    if len(vector) != expected:
        raise RuntimeError(
            f"The embedding model returned {len(vector)} numbers but EMBEDDING_DIM is {expected}. "
            "Set EMBEDDING_DIM to the model's size, then run: python -m app.reindex"
        )


def search_chunks(business_id: str, query: str, k: int) -> list[Document]:
    """Top-k passages of one business using hybrid search (pgvector cosine + PostgreSQL
    full-text ts_rank_cd merged with Reciprocal Rank Fusion) and multi-document diversity.
    Blocking; call from a worker thread."""
    if k <= 0:
        return []

    embed_cache = get_embedding_cache()
    embed_key = normalize_question(query)
    vector = embed_cache.get(embed_key)
    if vector is None:
        vector = get_embeddings().embed_query(query)
        check_dimension(vector)
        embed_cache.set(embed_key, vector)

    s = get_settings()
    candidate_limit = max(k * 4, s.reranker_candidates)
    min_similarity = s.min_similarity
    fts_text = _fts_query_text(query)

    distance = Chunk.embedding.cosine_distance(vector)
    vec_stmt = (
        select(
            Chunk.id,
            Chunk.doc_id,
            Chunk.content,
            Chunk.filename,
            Chunk.page,
            Chunk.chunk_index,
            distance.label("distance"),
        )
        .where(Chunk.business_id == business_id)
        .order_by(distance)
        .limit(candidate_limit)
    )

    merged: dict[int, dict[str, Any]] = {}

    with session_scope() as db:
        # 1. Dense vector search
        vec_rank = 0
        for chunk_id, doc_id, content, filename, page, chunk_index, dist in db.execute(vec_stmt):
            similarity = 1.0 - float(dist)
            if similarity < min_similarity:
                continue
            vec_rank += 1
            merged[chunk_id] = {
                "doc_id": doc_id,
                "content": content,
                "filename": filename,
                "page": page,
                "chunk_index": chunk_index,
                "similarity": similarity,
                "fts_rank": 0.0,
                "rrf_score": 1.0 / (RRF_K + vec_rank),
            }

        # 2. Full-text lexical search (exact matches, codes, acronyms, proper nouns)
        if fts_text:
            fts_rows = db.execute(
                _FTS_SQL,
                {"business_id": business_id, "fts_text": fts_text, "limit": candidate_limit},
            )
            for fts_pos, (chunk_id, doc_id, content, filename, page, chunk_index, rank) in enumerate(
                fts_rows, start=1
            ):
                rrf_add = 1.0 / (RRF_K + fts_pos)
                rank_val = float(rank)
                if chunk_id in merged:
                    merged[chunk_id]["rrf_score"] += rrf_add
                    merged[chunk_id]["fts_rank"] = rank_val
                else:
                    merged[chunk_id] = {
                        "doc_id": doc_id,
                        "content": content,
                        "filename": filename,
                        "page": page,
                        "chunk_index": chunk_index,
                        "similarity": None,
                        "fts_rank": rank_val,
                        "rrf_score": rrf_add,
                    }

    if not merged:
        return []

    ranked = sorted(
        merged.values(),
        key=lambda item: (item["rrf_score"], item["similarity"] or 0.0, item["fts_rank"]),
        reverse=True,
    )

    rrf_docs: list[Document] = []
    for item in ranked[: max(k, s.reranker_candidates)]:
        metadata: dict[str, Any] = {
            "doc_id": item["doc_id"],
            "filename": item["filename"],
            "chunk": item["chunk_index"],
            "rrf_score": round(item["rrf_score"], 5),
        }
        if item["similarity"] is not None:
            metadata["similarity"] = round(item["similarity"], 3)
        if item["fts_rank"] > 0.0:
            metadata["fts_rank"] = round(item["fts_rank"], 4)
        if item["page"] is not None:
            metadata["page"] = item["page"]
        rrf_docs.append(Document(page_content=item["content"], metadata=metadata))

    # 3. Cross-encoder reranking (retrieve more, keep best)
    reranked_docs = rerank_documents(query, rrf_docs)
    if len(reranked_docs) <= k:
        return reranked_docs

    # Prefer diversity across documents so one document does not crowd out others,
    # while falling back to the remaining highest-scoring chunks if needed.
    max_per_doc = max(1, k // 2)
    selected: list[Document] = []
    overflow: list[Document] = []
    counts: dict[str, int] = {}

    for doc in reranked_docs:
        doc_id = doc.metadata["doc_id"]
        if len(selected) < k and counts.get(doc_id, 0) < max_per_doc:
            selected.append(doc)
            counts[doc_id] = counts.get(doc_id, 0) + 1
        else:
            overflow.append(doc)

    if len(selected) < k:
        selected.extend(overflow[: k - len(selected)])

    return selected
