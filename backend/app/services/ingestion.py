from datetime import datetime, timezone
import logging
from pathlib import Path

from langchain_community.document_loaders import Docx2txtLoader, PyPDFLoader, TextLoader
from langchain_core.documents import Document
from langchain_text_splitters import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter
from sqlalchemy import delete, func, select

from app.config import get_settings
from app.db import Chunk, session_scope
from app.schemas import DocumentInfo
from app.services.cache import bump_doc_version
from app.services.llm import get_embeddings
from app.services.vectorstore import check_dimension

log = logging.getLogger("uvicorn.error")

SUPPORTED_EXTENSIONS = {".pdf", ".txt", ".md", ".docx"}
BATCH_SIZE = 32
_MD_HEADERS = [("#", "h1"), ("##", "h2"), ("###", "h3"), ("####", "h4")]


def _load_pdf(path: Path) -> list[Document]:
    try:
        import pymupdf4llm

        page_chunks = pymupdf4llm.to_markdown(str(path), page_chunks=True)
        docs: list[Document] = []
        for idx, item in enumerate(page_chunks, start=1):
            text = (item.get("text") or "").strip()
            if not text:
                continue
            meta = item.get("metadata") or {}
            page_num = meta.get("page_number") or meta.get("page") or idx
            docs.append(
                Document(
                    page_content=text,
                    metadata={"page": int(page_num), "is_markdown": True},
                )
            )
        if docs:
            return docs
    except Exception as exc:  # noqa: BLE001 - fall back to PyPDFLoader if pymupdf4llm fails
        log.warning("pymupdf4llm failed for %s (%s); falling back to PyPDFLoader", path.name, exc)

    pages = PyPDFLoader(str(path)).load()
    for p in pages:
        if p.metadata.get("page") is not None:
            p.metadata["page"] = int(p.metadata["page"]) + 1  # normalize to 1-based
    return pages


def _load(path: Path) -> list[Document]:
    ext = path.suffix.lower()
    if ext == ".pdf":
        return _load_pdf(path)
    if ext == ".docx":
        return Docx2txtLoader(str(path)).load()
    docs = TextLoader(str(path), encoding="utf-8").load()
    if ext == ".md":
        for d in docs:
            d.metadata["is_markdown"] = True
    return docs


def _split_documents(pages: list[Document], chunk_size: int, chunk_overlap: int) -> list[Document]:
    md_splitter = MarkdownHeaderTextSplitter(
        headers_to_split_on=_MD_HEADERS,
        strip_headers=True,
    )
    char_splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
    )

    pre_chunks: list[Document] = []
    for doc in pages:
        if doc.metadata.get("is_markdown"):
            sections = md_splitter.split_text(doc.page_content)
            for sec in sections:
                heading_parts = [
                    sec.metadata[k].strip()
                    for _, k in _MD_HEADERS
                    if sec.metadata.get(k) and sec.metadata[k].strip()
                ]
                merged_meta = dict(doc.metadata)
                if heading_parts:
                    merged_meta["section"] = " > ".join(heading_parts)
                pre_chunks.append(Document(page_content=sec.page_content, metadata=merged_meta))
        else:
            pre_chunks.append(doc)

    return char_splitter.split_documents(pre_chunks)


def _with_context_header(filename: str, section: str | None, text: str) -> str:
    header_lines = [f"Document: {filename}"]
    if section:
        header_lines.append(f"Section: {section}")
    return "\n".join(header_lines) + "\n\n" + text


def ingest_file(business_id: str, path: Path, doc_id: str, filename: str) -> DocumentInfo:
    """Load -> split -> prepend contextual headers -> embed -> store, all or nothing.
    Blocking; call it from a worker thread."""
    s = get_settings()
    pages = _load(path)
    # PostgreSQL text cannot hold NUL bytes, which some PDF extractors emit.
    chunks = [
        c
        for c in _split_documents(pages, s.chunk_size, s.chunk_overlap)
        if c.page_content.replace("\x00", "").strip()
    ]
    if not chunks:
        raise ValueError("No extractable text found (scanned PDFs need OCR first).")

    texts = [
        _with_context_header(
            filename,
            c.metadata.get("section"),
            c.page_content.replace("\x00", "").strip(),
        )
        for c in chunks
    ]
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
                page=int(page) if page is not None else None,
                chunk_index=i,
                content=text,
                embedding=vector,
                uploaded_at=uploaded_at,
            )
        )
    with session_scope() as db:
        db.add_all(rows)
        db.commit()
    bump_doc_version(business_id)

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
        bump_doc_version(business_id)
        for f in (get_settings().uploads_dir / business_id).glob(f"{doc_id}.*"):
            f.unlink(missing_ok=True)
    return removed
