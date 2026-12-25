import base64
import hashlib
import hmac
import os
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from app.config import get_settings
from app.db import User, session_scope
from app.schemas import BusinessOut, UserOut

_bearer = HTTPBearer(auto_error=False)
_SCRYPT = dict(n=2**14, r=8, p=1, dklen=32)


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT)
    return "scrypt${}${}".format(base64.b64encode(salt).decode(), base64.b64encode(digest).decode())


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_b64, digest_b64 = stored.split("$")
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
    except ValueError:
        return False
    actual = hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT)
    return hmac.compare_digest(actual, expected)


@lru_cache
def _dummy_hash() -> str:
    return hash_password("not-a-real-password")


def check_credentials(user: User | None, password: str) -> bool:
    """Always runs one scrypt, so unknown usernames take as long as wrong passwords."""
    if user is None:
        verify_password(password, _dummy_hash())
        return False
    return verify_password(password, user.password_hash)


_RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def generate_recovery_code() -> str:
    """Generate a high-entropy, human-readable 16-char recovery code (XXXX-XXXX-XXXX-XXXX)."""
    raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(16))
    return "-".join(raw[i : i + 4] for i in range(0, 16, 4))


def normalize_recovery_code(code: str) -> str:
    return "".join(ch for ch in code.upper() if ch.isalnum())


def hash_recovery_code(code: str) -> str:
    return hash_password(normalize_recovery_code(code))


def check_recovery_code(user: User | None, code: str) -> bool:
    """Constant-time recovery code verification (prevents username enumeration)."""
    normalized = normalize_recovery_code(code)
    if user is None or not user.recovery_code_hash:
        verify_password(normalized, _dummy_hash())
        return False
    return verify_password(normalized, user.recovery_code_hash)


def generate_email_token() -> str:
    """URL-safe random token for Gmail verification and password reset links."""
    return secrets.token_urlsafe(32)


def hash_email_token(token: str) -> str:
    """Deterministic SHA-256 hash so high-entropy email tokens can be looked up directly."""
    return hashlib.sha256(token.strip().encode()).hexdigest()


def create_access_token(user_id: str) -> str:
    s = get_settings()
    expires = datetime.now(timezone.utc) + timedelta(minutes=s.jwt_expire_minutes)
    return jwt.encode({"sub": user_id, "exp": expires}, s.jwt_secret, algorithm="HS256")


class LoginThrottle:
    """In-memory limiter: too many failed sign-ins for one IP and username get a 429.
    Per-process only; use Redis or your reverse proxy when you run several workers."""

    def __init__(self, max_failures: int = 8, window_seconds: int = 300):
        self.max_failures = max_failures
        self.window = window_seconds
        self._failures: dict[str, deque[float]] = defaultdict(deque)

    @staticmethod
    def key(request: Request, scope: str, username: str) -> str:
        ip = request.client.host if request.client else "unknown"
        return f"{scope}|{ip}|{username}"

    def _recent(self, key: str) -> deque[float]:
        q = self._failures[key]
        cutoff = time.monotonic() - self.window
        while q and q[0] < cutoff:
            q.popleft()
        return q

    def check(self, key: str) -> None:
        if len(self._recent(key)) >= self.max_failures:
            raise HTTPException(status_code=429, detail="Too many failed attempts. Try again in a few minutes.")

    def fail(self, key: str) -> None:
        self._recent(key).append(time.monotonic())

    def clear(self, key: str) -> None:
        self._failures.pop(key, None)


throttle = LoginThrottle()


class ChatRateLimiter:
    """Thread-safe sliding-window rate limiter per user and per client IP for /api/chat."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _client_ip(self, request: Request) -> str:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
        return request.client.host if request.client else "unknown"

    def check(self, request: Request, user_id: str) -> None:
        s = get_settings()
        limit = s.chat_rate_limit_requests
        window = s.chat_rate_limit_window_seconds
        if limit <= 0 or window <= 0:
            return

        now = time.monotonic()
        keys = (f"user:{user_id}", f"ip:{self._client_ip(request)}")
        with self._lock:
            for key in keys:
                bucket = self._hits[key]
                while bucket and now - bucket[0] >= window:
                    bucket.popleft()
                if len(bucket) >= limit:
                    retry_after = max(1, int(window - (now - bucket[0])) + 1)
                    raise HTTPException(
                        status_code=429,
                        detail=f"Rate limit exceeded ({limit} requests per {window}s). "
                        f"Please wait {retry_after}s before trying again.",
                        headers={"Retry-After": str(retry_after)},
                    )
            for key in keys:
                self._hits[key].append(now)


chat_rate_limiter = ChatRateLimiter()


class AuthContext(BaseModel):
    """Plain snapshot of who is calling, safe to use after the DB session is closed."""

    user: UserOut
    business: BusinessOut


def get_context(creds: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> AuthContext:
    unauthorized = HTTPException(status_code=401, detail="Sign in to continue.")
    if creds is None:
        raise unauthorized
    try:
        payload = jwt.decode(creds.credentials, get_settings().jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise unauthorized from None
    with session_scope() as db:
        user = db.get(User, payload.get("sub", ""))
        if user is None:
            raise unauthorized
        return AuthContext(
            user=UserOut.model_validate(user),
            business=BusinessOut.model_validate(user.business),
        )


def require_manager(ctx: AuthContext = Depends(get_context)) -> AuthContext:
    if ctx.user.role != "manager":
        raise HTTPException(status_code=403, detail="Only the document manager can do this.")
    return ctx
