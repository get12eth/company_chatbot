from datetime import datetime, timezone
from pathlib import Path

from langchain_community.document_loaders import Docx2txtLoader, PyPDFLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from sqlalchemy import delete, func, select

from app.config import get_settings
from app.db import Chunk, session_scope
from app.schemas import DocumentInfo
from app.services.llm import get_embeddings
from app.services.vectorstore import check_dimension

SUPPORTED_EXTENSIONS = {".pdf", ".txt", ".md", ".docx"}
BATCH_SIZE = 32


def _load(path: Path):
    ext = path.suffix.lower()
    if ext == ".pdf":
        return PyPDFLoader(str(path)).load()
    if ext == ".docx":
        return Docx2txtLoader(str(path)).load()
    return TextLoader(str(path), encoding="utf-8").load()


def ingest_file(business_id: str, path: Path, doc_id: str, filename: str) -> DocumentInfo:
    """Load -> split -> embed -> store, all or nothing. Blocking; call it from a worker thread."""
    s = get_settings()
    pages = _load(path)
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=s.chunk_size, chunk_overlap=s.chunk_overlap
    )
    # PostgreSQL text cannot hold NUL bytes, which some PDF extractors emit.
    chunks = [c for c in splitter.split_documents(pages) if c.page_content.replace("\x00", "").strip()]
    if not chunks:
        raise ValueError("No extractable text found (scanned PDFs need OCR first).")

    texts = [c.page_content.replace("\x00", "") for c in chunks]
    embeddings = get_embeddings()
    vectors: list[list[float]] = []
    for start in range(0, len(texts), BATCH_SIZE):
        vectors.extend(embeddings.embed_documents(texts[start : start + BATCH_SIZE]))
    check_dimension(vectors[0])

    uploaded_at = datetime.now(timezone.utc)
    rows = []
    for i, (chunk, text, vector) in enumerate(zip(chunks, texts, vectors)):
        page = chunk.metadata.get("page")
        rows.append(
            Chunk(
                business_id=business_id,
                doc_id=doc_id,
                filename=filename[:255],
                page=int(page) + 1 if page is not None else None,  # 1-based for humans
                chunk_index=i,
                content=text,
                embedding=vector,
                uploaded_at=uploaded_at,
            )
        )
    with session_scope() as db:
        db.add_all(rows)
        db.commit()

    return DocumentInfo(
        doc_id=doc_id, filename=filename, chunks=len(rows), uploaded_at=uploaded_at.isoformat()
    )


def list_documents(business_id: str) -> list[DocumentInfo]:
    uploaded = func.min(Chunk.uploaded_at)
    stmt = (
        select(Chunk.doc_id, func.min(Chunk.filename), func.count(Chunk.id), uploaded)
        .where(Chunk.business_id == business_id)
        .group_by(Chunk.doc_id)
        .order_by(uploaded.desc())
    )
    with session_scope() as db:
        return [
            DocumentInfo(doc_id=doc_id, filename=name, chunks=count, uploaded_at=when.isoformat())
            for doc_id, name, count, when in db.execute(stmt)
        ]


def delete_document(business_id: str, doc_id: str) -> bool:
    with session_scope() as db:
        result = db.execute(
            delete(Chunk).where(Chunk.business_id == business_id, Chunk.doc_id == doc_id)
        )
        db.commit()
        removed = result.rowcount > 0
    if removed:
        for f in (get_settings().uploads_dir / business_id).glob(f"{doc_id}.*"):
            f.unlink(missing_ok=True)
    return removed
