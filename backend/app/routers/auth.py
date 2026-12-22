import re
import secrets
import shutil

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import (
    AuthContext,
    check_credentials,
    check_recovery_code,
    create_access_token,
    generate_recovery_code,
    hash_password,
    hash_recovery_code,
    require_manager,
    throttle,
)
from app.config import get_settings
from app.db import Business, User, get_db
from app.schemas import (
    AuthResponse,
    ForgotPasswordReset,
    LoginRequest,
    RegisterManager,
    ResetPasswordResponse,
    UserOut,
)

router = APIRouter(prefix="/api/auth", tags=["document manager"])


def _make_slug(db: Session, name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "assistant"
    while True:
        slug = f"{base}-{secrets.token_hex(2)}"
        if db.scalar(select(Business.id).where(Business.slug == slug)) is None:
            return slug


def _response(user: User, recovery_code: str | None = None) -> AuthResponse:
    return AuthResponse(
        access_token=create_access_token(user.id),
        user=UserOut.model_validate(user),
        recovery_code=recovery_code,
    )


@router.post("/register", response_model=AuthResponse, status_code=201)
def register(body: RegisterManager, db: Session = Depends(get_db)):
    """Creates a business and its first account, the document manager."""
    taken = HTTPException(status_code=409, detail="That username is taken.")
    if db.scalar(select(User.id).where(User.username == body.username, User.role == "manager")):
        raise taken
    recovery_code = generate_recovery_code()
    business = Business(name=body.business_name.strip(), slug=_make_slug(db, body.business_name))
    user = User(
        business=business,
        username=body.username,
        role="manager",
        password_hash=hash_password(body.password),
        recovery_code_hash=hash_recovery_code(recovery_code),
    )
    db.add_all([business, user])
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise taken from None
    return _response(user, recovery_code=recovery_code)


@router.post("/login", response_model=AuthResponse)
def login(body: LoginRequest, request: Request, db: Session = Depends(get_db)):
    """Dashboard sign-in. Only document managers can use it."""
    key = throttle.key(request, "dashboard", body.username)
    throttle.check(key)
    user = db.scalar(select(User).where(User.username == body.username, User.role == "manager"))
    if not check_credentials(user, body.password):
        throttle.fail(key)
        raise HTTPException(status_code=401, detail="Incorrect username or password.")
    throttle.clear(key)
    return _response(user)


@router.post("/reset-password", response_model=ResetPasswordResponse)
def reset_manager_password(
    body: ForgotPasswordReset, request: Request, db: Session = Depends(get_db)
):
    """Reset a forgotten password for a document manager using their one-time recovery code."""
    key = throttle.key(request, "dashboard:reset", body.username)
    throttle.check(key)
    user = db.scalar(select(User).where(User.username == body.username, User.role == "manager"))
    if not check_recovery_code(user, body.recovery_code):
        throttle.fail(key)
        raise HTTPException(status_code=401, detail="Invalid username or recovery code.")
    assert user is not None
    throttle.clear(key)
    new_code = generate_recovery_code()
    user.password_hash = hash_password(body.new_password)
    user.recovery_code_hash = hash_recovery_code(new_code)
    db.commit()
    return ResetPasswordResponse(recovery_code=new_code)


@router.get("/me", response_model=UserOut)
def me(ctx: AuthContext = Depends(require_manager)):
    return ctx.user


@router.delete("/me", status_code=204)
def delete_business(ctx: AuthContext = Depends(require_manager), db: Session = Depends(get_db)):
    """Removes the business, its accounts, its uploaded files and its vectors (database cascade)."""
    shutil.rmtree(get_settings().uploads_dir / ctx.business.id, ignore_errors=True)
    business = db.get(Business, ctx.business.id)
    if business:
        db.delete(business)
        db.commit()
    return Response(status_code=204)
