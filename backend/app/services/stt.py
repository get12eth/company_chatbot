"""Production Speech-to-Text service supporting local faster-whisper and OpenAI/Groq Whisper APIs."""

from __future__ import annotations

import logging
import os
import tempfile
from functools import lru_cache
from pathlib import Path

import httpx

from app.config import get_settings

log = logging.getLogger("uvicorn.error")


@lru_cache(maxsize=1)
def _get_whisper_model():
    from faster_whisper import WhisperModel

    s = get_settings()
    log.info("Loading faster-whisper model=%s device=%s compute=%s", s.stt_model, s.stt_device, s.stt_compute_type)
    return WhisperModel(s.stt_model, device=s.stt_device, compute_type=s.stt_compute_type)


def _transcribe_local(data: bytes, filename: str) -> str:
    s = get_settings()
    suffix = Path(filename).suffix or ".webm"
    fd, tmp_path = tempfile.mkstemp(suffix=suffix)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        model = _get_whisper_model()
        segments, _ = model.transcribe(
            tmp_path,
            language=s.stt_language or None,
            vad_filter=True,
        )
        return " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def _transcribe_openai_api(data: bytes, filename: str, content_type: str | None) -> str:
    s = get_settings()
    base_url = (s.stt_base_url or "https://api.openai.com/v1").rstrip("/")
    headers = {}
    if s.stt_api_key:
        headers["Authorization"] = f"Bearer {s.stt_api_key}"

    form_data: dict[str, str] = {"model": s.stt_model}
    if s.stt_language:
        form_data["language"] = s.stt_language

    files = {"file": (filename or "recording.webm", data, content_type or "audio/webm")}
    with httpx.Client(timeout=60.0) as client:
        res = client.post(f"{base_url}/audio/transcriptions", headers=headers, data=form_data, files=files)
        if res.status_code >= 400:
            raise RuntimeError(f"STT API error ({res.status_code}): {res.text[:200]}")
        payload = res.json()
        return str(payload.get("text") or "").strip()


def transcribe_audio(data: bytes, filename: str = "recording.webm", content_type: str | None = None) -> str:
    s = get_settings()
    if s.stt_provider == "none":
        raise RuntimeError("Speech-to-text is disabled (STT_PROVIDER=none).")
    if s.stt_provider == "openai":
        return _transcribe_openai_api(data, filename, content_type)
    return _transcribe_local(data, filename)
