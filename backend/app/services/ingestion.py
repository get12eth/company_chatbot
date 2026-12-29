import csv
from datetime import datetime, timezone
from functools import lru_cache
import ipaddress
import logging
from pathlib import Path
import socket
from urllib.parse import urlparse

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

SUPPORTED_EXTENSIONS = {".pdf", ".txt", ".md", ".docx", ".odt", ".csv", ".xlsx", ".pptx"}
BATCH_SIZE = 32
_MD_HEADERS = [("#", "h1"), ("##", "h2"), ("###", "h3"), ("####", "h4")]


def _format_table_rows(rows: list[list[str]], section: str | None = None) -> list[Document]:
    cleaned_rows = [
        [str(cell).strip() if cell is not None else "" for cell in row]
        for row in rows
    ]
    cleaned_rows = [r for r in cleaned_rows if any(r)]
    if not cleaned_rows:
        return []

    headers = cleaned_rows[0]
    data_rows = cleaned_rows[1:] if len(cleaned_rows) > 1 else []
    if not data_rows:
        meta = {"section": section} if section else {}
        return [Document(page_content=" | ".join(h for h in headers if h), metadata=meta)]

    lines: list[str] = []
    for row in data_rows:
        pairs = []
        for idx, val in enumerate(row):
            if not val:
                continue
            col = headers[idx] if idx < len(headers) and headers[idx] else f"Column {idx + 1}"
            pairs.append(f"{col}: {val}")
        if pairs:
            lines.append(" | ".join(pairs))

    if not lines:
        return []

    meta = {"section": section} if section else {}
    # Group ~12 rows per Document so table chunks stay dense and readable.
    docs: list[Document] = []
    for start in range(0, len(lines), 12):
        docs.append(Document(page_content="\n".join(lines[start : start + 12]), metadata=dict(meta)))
    return docs


def _load_csv(path: Path) -> list[Document]:
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    return _format_table_rows(rows)


def _load_xlsx(path: Path) -> list[Document]:
    import openpyxl

    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    docs: list[Document] = []
    try:
        for sheet in wb.worksheets:
            rows = [list(r) for r in sheet.iter_rows(values_only=True)]
            docs.extend(_format_table_rows(rows, section=f"Sheet: {sheet.title}"))
    finally:
        wb.close()
    return docs


def _load_pptx(path: Path) -> list[Document]:
    from pptx import Presentation

    prs = Presentation(str(path))
    docs: list[Document] = []
    for idx, slide in enumerate(prs.slides, start=1):
        title = ""
        parts: list[str] = []
        if slide.shapes.title and slide.shapes.title.text:
            title = slide.shapes.title.text.strip()
        for shape in slide.shapes:
            if shape.has_text_frame:
                text = "\n".join(p.text.strip() for p in shape.text_frame.paragraphs if p.text.strip())
                if text:
                    parts.append(text)
            if shape.has_table:
                for row in shape.table.rows:
                    cells = [c.text.strip() for c in row.cells if c.text.strip()]
                    if cells:
                        parts.append(" | ".join(cells))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                parts.append(f"Notes: {notes}")
        content = "\n\n".join(parts).strip()
        if content:
            meta: dict = {"page": idx}
            if title:
                meta["section"] = title
            docs.append(Document(page_content=content, metadata=meta))
    return docs


def _validate_public_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Enter a valid http:// or https:// URL.")
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".local"):
        raise ValueError("Local or private network URLs are not allowed.")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve hostname: {host}") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise ValueError("Private or internal IP addresses are not allowed.")
    return parsed.geturl()


def _html_to_markdown(html: str) -> tuple[str, str]:
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(html, "html.parser")
    title = soup.title.string.strip() if soup.title and soup.title.string else ""
    for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "iframe"]):
        tag.decompose()

    root = soup.find("main") or soup.find("article") or soup.body or soup
    blocks: list[str] = []
    for el in root.find_all(["h1", "h2", "h3", "h4", "p", "li", "tr", "pre"]):
        text = " ".join(el.get_text(" ", strip=True).split())
        if not text:
            continue
        name = el.name
        if name == "h1":
            blocks.append(f"# {text}")
        elif name == "h2":
            blocks.append(f"## {text}")
        elif name == "h3":
            blocks.append(f"### {text}")
        elif name == "h4":
            blocks.append(f"#### {text}")
        elif name == "li":
            blocks.append(f"- {text}")
        elif name == "tr":
            cells = [" ".join(c.get_text(" ", strip=True).split()) for c in el.find_all(["th", "td"])]
            cells = [c for c in cells if c]
            if cells:
                blocks.append(" | ".join(cells))
        else:
            blocks.append(text)

    if not blocks:
        fallback = " ".join(root.get_text(" ", strip=True).split())
        if fallback:
            blocks.append(fallback)

    return title, "\n\n".join(blocks)


def ingest_url(business_id: str, url: str, doc_id: str) -> DocumentInfo:
    """Fetch a public webpage, convert to clean Markdown, save a snapshot, and ingest."""
    import httpx

    clean_url = _validate_public_url(url)
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
        "Accept-Language": "en-US,en;q=0.9",
        "Upgrade-Insecure-Requests": "1",
    }
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=20.0,
            headers=headers,
        ) as client:
            res = client.get(clean_url)
            res.raise_for_status()
            content_type = res.headers.get("content-type", "").lower()
            if "text/html" not in content_type and "text/plain" not in content_type:
                raise ValueError(f"Unsupported URL content type: {content_type or 'unknown'}")
            raw_text = res.text
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        if code in (401, 403, 429):
            raise ValueError(
                f"This website blocked automated fetching (HTTP {code}). "
                "Open the page in your browser, save it as a PDF (Ctrl+P -> Save as PDF), and upload it instead."
            ) from exc
        if code == 404:
            raise ValueError("That webpage was not found (HTTP 404). Check the URL and try again.") from exc
        raise ValueError(f"Could not fetch that webpage (HTTP {code}).") from exc
    except httpx.RequestError as exc:
        raise ValueError(f"Could not reach that webpage: {exc}") from exc

    if "text/plain" in content_type:
        title, markdown = "", raw_text.strip()
    else:
        title, markdown = _html_to_markdown(raw_text)

    if not markdown.strip():
        raise ValueError("No extractable text found at that URL.")

    s = get_settings()
    target_dir = s.uploads_dir / business_id
    target_dir.mkdir(parents=True, exist_ok=True)
    saved = target_dir / f"{doc_id}.md"
    saved.write_text(markdown, encoding="utf-8")

    label = f"{title} ({clean_url})" if title else clean_url
    try:
        return ingest_file(business_id, saved, doc_id, label[:255])
    except Exception:
        saved.unlink(missing_ok=True)
        raise


@lru_cache
def _get_ocr():
    from rapidocr_onnxruntime import RapidOCR

    return RapidOCR()


def _ocr_pdf(path: Path) -> list[Document]:
    """Render each page of a scanned PDF and extract text via RapidOCR (ONNX on CPU)."""
    import pymupdf

    ocr = _get_ocr()
    docs: list[Document] = []
    with pymupdf.open(str(path)) as pdf:
        for idx, page in enumerate(pdf, start=1):
            pix = page.get_pixmap(dpi=200)
            result, _ = ocr(pix.tobytes("png"))
            if not result:
                continue
            lines = [item[1].strip() for item in result if len(item) >= 2 and item[1].strip()]
            text = "\n".join(lines).strip()
            if text:
                docs.append(Document(page_content=text, metadata={"page": idx}))
    return docs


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
    except Exception as exc:  # noqa: BLE001 - fall back to PyPDFLoader/OCR if pymupdf4llm fails
        log.warning("pymupdf4llm failed for %s (%s); falling back to PyPDFLoader", path.name, exc)

    pages = [
        p for p in PyPDFLoader(str(path)).load() if p.page_content.replace("\x00", "").strip()
    ]
    for p in pages:
        if p.metadata.get("page") is not None:
            p.metadata["page"] = int(p.metadata["page"]) + 1  # normalize to 1-based
    if pages:
        return pages

    # Scanned/image-only PDF: fall back to RapidOCR automatically.
    try:
        log.info("No text layer found in %s; running RapidOCR fallback", path.name)
        return _ocr_pdf(path)
    except Exception as exc:  # noqa: BLE001
        log.warning("RapidOCR fallback failed for %s: %s", path.name, exc)
        return []


def _load_odt(path: Path) -> list[Document]:
    """Extract readable text from an OpenDocument Text (.odt) archive."""
    import zipfile
    import xml.etree.ElementTree as ET

    with zipfile.ZipFile(path) as zf:
        xml_bytes = zf.read("content.xml")

    root = ET.fromstring(xml_bytes)
    blocks: list[str] = []
    for elem in root.iter():
        tag = elem.tag.split("}")[-1]
        if tag in ("h", "p"):
            text = " ".join("".join(elem.itertext()).split())
            if text:
                blocks.append(text)
    content = "\n\n".join(blocks).strip()
    return [Document(page_content=content, metadata={"source": str(path)})] if content else []


def _load(path: Path) -> list[Document]:
    ext = path.suffix.lower()
    if ext == ".pdf":
        return _load_pdf(path)
    if ext == ".docx":
        return Docx2txtLoader(str(path)).load()
    if ext == ".odt":
        return _load_odt(path)
    if ext == ".csv":
        return _load_csv(path)
    if ext == ".xlsx":
        return _load_xlsx(path)
    if ext == ".pptx":
        return _load_pptx(path)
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
