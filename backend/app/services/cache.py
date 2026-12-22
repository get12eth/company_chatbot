from collections import OrderedDict
import re
import threading
import time
from typing import Generic, TypeVar

from app.config import get_settings

K = TypeVar("K")
V = TypeVar("V")


class TTLLRUCache(Generic[K, V]):
    """Thread-safe in-memory LRU cache with per-entry TTL."""

    def __init__(self, maxsize: int, ttl_seconds: float) -> None:
        self._maxsize = max(0, maxsize)
        self._ttl = max(0.0, float(ttl_seconds))
        self._data: OrderedDict[K, tuple[float, V]] = OrderedDict()
        self._lock = threading.Lock()

    @property
    def enabled(self) -> bool:
        return self._maxsize > 0 and self._ttl > 0.0

    def get(self, key: K) -> V | None:
        if not self.enabled:
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if now >= expires_at:
                self._data.pop(key, None)
                return None
            self._data.move_to_end(key)
            return value

    def set(self, key: K, value: V) -> None:
        if not self.enabled:
            return
        expires_at = time.monotonic() + self._ttl
        with self._lock:
            self._data[key] = (expires_at, value)
            self._data.move_to_end(key)
            while len(self._data) > self._maxsize:
                self._data.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


_doc_versions: dict[str, int] = {}
_doc_versions_lock = threading.Lock()


def get_doc_version(business_id: str) -> int:
    with _doc_versions_lock:
        return _doc_versions.get(business_id, 0)


def bump_doc_version(business_id: str) -> int:
    """Increment the business's document version so cached answers invalidate immediately."""
    with _doc_versions_lock:
        version = _doc_versions.get(business_id, 0) + 1
        _doc_versions[business_id] = version
        return version


def normalize_question(text: str) -> str:
    """Normalize whitespace, casing, and trailing punctuation for cache keys."""
    collapsed = re.sub(r"\s+", " ", text.strip().lower())
    return collapsed.rstrip("?!.")


_embedding_cache: TTLLRUCache[str, list[float]] | None = None
_answer_cache: TTLLRUCache[tuple, tuple[list[dict], str, list[str]]] | None = None


def get_embedding_cache() -> TTLLRUCache[str, list[float]]:
    global _embedding_cache
    if _embedding_cache is None:
        s = get_settings()
        _embedding_cache = TTLLRUCache(s.embedding_cache_size, s.embedding_cache_ttl_seconds)
    return _embedding_cache


def get_answer_cache() -> TTLLRUCache[tuple, tuple[list[dict], str, list[str]]]:
    global _answer_cache
    if _answer_cache is None:
        s = get_settings()
        _answer_cache = TTLLRUCache(s.answer_cache_size, s.answer_cache_ttl_seconds)
    return _answer_cache
