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
    get_context,
    hash_password,
    hash_recovery_code,
    throttle,
)
from app.db import Business, User, get_db
from app.schemas import (
    AuthResponse,
    ForgotPasswordReset,
    LoginRequest,
    NewAccount,
    PublicBusiness,
    ResetPasswordResponse,
    SessionOut,
    UserOut,
)

router = APIRouter(prefix="/api", tags=["chat page"])

_PUBLIC_FIELDS = set(PublicBusiness.model_fields)


def _business_by_slug(db: Session, slug: str) -> Business:
    business = db.scalar(select(Business).where(Business.slug == slug))
    if business is None:
        raise HTTPException(status_code=404, detail="This assistant does not exist.")
    return business


def _response(user: User, recovery_code: str | None = None) -> AuthResponse:
    return AuthResponse(
        access_token=create_access_token(user.id),
        user=UserOut.model_validate(user),
        recovery_code=recovery_code,
    )


@router.get("/public/{slug}", response_model=PublicBusiness)
def public_info(slug: str, db: Session = Depends(get_db)):
    """Branding for the sign-in screen of the shared chat page. No account needed."""
    return PublicBusiness.model_validate(_business_by_slug(db, slug))


@router.post("/public/{slug}/login", response_model=AuthResponse)
def public_login(slug: str, body: LoginRequest, request: Request, db: Session = Depends(get_db)):
    business = _business_by_slug(db, slug)
    key = throttle.key(request, slug, body.username)
    throttle.check(key)
    user = db.scalar(
        select(User).where(User.business_id == business.id, User.username == body.username)
    )
    if not check_credentials(user, body.password):
        throttle.fail(key)
        raise HTTPException(status_code=401, detail="Incorrect username or password.")
    throttle.clear(key)
    return _response(user)


@router.post("/public/{slug}/register", response_model=AuthResponse, status_code=201)
def public_register(slug: str, body: NewAccount, db: Session = Depends(get_db)):
    """Self sign-up for chat users via the invited chat link."""
    business = _business_by_slug(db, slug)
    recovery_code = generate_recovery_code()
    user = User(
        business_id=business.id,
        username=body.username,
        role="member",
        password_hash=hash_password(body.password),
        recovery_code_hash=hash_recovery_code(recovery_code),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That username is taken.") from None
    return _response(user, recovery_code=recovery_code)


@router.post("/public/{slug}/reset-password", response_model=ResetPasswordResponse)
def public_reset_password(
    slug: str,
    body: ForgotPasswordReset,
    request: Request,
    db: Session = Depends(get_db),
):
    """Reset a forgotten password for a chat user using their one-time recovery code."""
    business = _business_by_slug(db, slug)
    key = throttle.key(request, f"{slug}:reset", body.username)
    throttle.check(key)
    user = db.scalar(
        select(User).where(User.business_id == business.id, User.username == body.username)
    )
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


@router.get("/session", response_model=SessionOut)
def session(ctx: AuthContext = Depends(get_context)):
    """Who the token belongs to, plus the branding of their assistant. Works for any role."""
    return SessionOut(
        user=ctx.user,
        business=PublicBusiness(**ctx.business.model_dump(include=_PUBLIC_FIELDS)),
    )
