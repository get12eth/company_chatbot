import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool

from app.auth import AuthContext, require_manager
from app.config import get_settings
from app.schemas import DocumentInfo, UploadError, UploadResult, UrlIngestRequest
from app.services.ingestion import (
    SUPPORTED_EXTENSIONS,
    delete_document,
    ingest_file,
    ingest_url,
    list_documents,
)

# Every route here needs the document manager role. Chat users get a 403.
router = APIRouter(prefix="/api/documents", tags=["documents"])


@router.get("", response_model=list[DocumentInfo])
async def get_documents(ctx: AuthContext = Depends(require_manager)):
    return await run_in_threadpool(list_documents, ctx.business.id)


@router.post("", response_model=UploadResult)
async def upload_documents(
    files: list[UploadFile] = File(...), ctx: AuthContext = Depends(require_manager)
):
    settings = get_settings()
    business_id = ctx.business.id
    target_dir = settings.uploads_dir / business_id
    target_dir.mkdir(parents=True, exist_ok=True)
    max_bytes = settings.max_upload_mb * 1024 * 1024

    ingested: list[DocumentInfo] = []
    errors: list[UploadError] = []

    for upload in files:
        filename = Path(upload.filename or "upload").name
        ext = Path(filename).suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            errors.append(
                UploadError(
                    filename=filename,
                    detail=f"Unsupported type. Use {', '.join(sorted(SUPPORTED_EXTENSIONS))}.",
                )
            )
            continue

        content = await upload.read()
        if len(content) > max_bytes:
            errors.append(
                UploadError(filename=filename, detail=f"Larger than {settings.max_upload_mb} MB.")
            )
            continue

        doc_id = uuid.uuid4().hex
        saved = target_dir / f"{doc_id}{ext}"
        saved.write_bytes(content)
        try:
            info = await run_in_threadpool(ingest_file, business_id, saved, doc_id, filename)
            ingested.append(info)
        except Exception as exc:  # noqa: BLE001 - report any loader/embedding failure per file
            saved.unlink(missing_ok=True)
            errors.append(UploadError(filename=filename, detail=str(exc)))

    return UploadResult(ingested=ingested, errors=errors)


@router.post("/url", response_model=DocumentInfo, status_code=201)
async def upload_url(
    body: UrlIngestRequest, ctx: AuthContext = Depends(require_manager)
):
    doc_id = uuid.uuid4().hex
    try:
        return await run_in_threadpool(ingest_url, ctx.business.id, body.url, doc_id)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)) from None


@router.delete("/{doc_id}", status_code=204)
async def remove_document(doc_id: str, ctx: AuthContext = Depends(require_manager)):
    removed = await run_in_threadpool(delete_document, ctx.business.id, doc_id)
    if not removed:
        raise HTTPException(status_code=404, detail="Document not found.")
    return Response(status_code=204)
