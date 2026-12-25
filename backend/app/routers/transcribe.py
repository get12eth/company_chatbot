from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

from app.auth import AuthContext, get_context
from app.services.stt import transcribe_audio

router = APIRouter(prefix="/api/transcribe", tags=["transcribe"])

MAX_AUDIO_BYTES = 15 * 1024 * 1024  # 15 MB


@router.post("")
async def transcribe(
    file: UploadFile = File(...),
    _: AuthContext = Depends(get_context),
):
    data = await file.read(MAX_AUDIO_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio recording.")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio recording exceeds 15 MB limit.")

    try:
        text = await run_in_threadpool(
            transcribe_audio,
            data,
            file.filename or "recording.webm",
            file.content_type,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}")

    return {"text": text}
