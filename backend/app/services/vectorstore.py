from langchain_core.documents import Document
from sqlalchemy import select

from app.config import get_settings
from app.db import Chunk, session_scope
from app.services.llm import get_embeddings


def check_dimension(vector: list[float]) -> None:
    expected = get_settings().embedding_dim
    if len(vector) != expected:
        raise RuntimeError(
            f"The embedding model returned {len(vector)} numbers but EMBEDDING_DIM is {expected}. "
            "Set EMBEDDING_DIM to the model's size, then run: python -m app.reindex"
        )


def search_chunks(business_id: str, query: str, k: int) -> list[Document]:
    """Top-k passages of one business by cosine similarity. Blocking; call from a worker thread."""
    vector = get_embeddings().embed_query(query)
    check_dimension(vector)

    distance = Chunk.embedding.cosine_distance(vector)
    stmt = (
        select(Chunk.content, Chunk.filename, Chunk.page, Chunk.chunk_index, distance.label("distance"))
        .where(Chunk.business_id == business_id)
        .order_by(distance)
        .limit(k)
    )
    min_similarity = get_settings().min_similarity

    docs: list[Document] = []
    with session_scope() as db:
        for content, filename, page, chunk_index, dist in db.execute(stmt):
            similarity = 1.0 - float(dist)
            if similarity < min_similarity:
                continue
            metadata = {"filename": filename, "chunk": chunk_index, "similarity": round(similarity, 3)}
            if page is not None:
                metadata["page"] = page
            docs.append(Document(page_content=content, metadata=metadata))
    return docs
