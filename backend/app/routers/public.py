from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import (
    AuthContext,
    check_credentials,
    create_access_token,
    generate_email_token,
    get_context,
    hash_email_token,
    hash_password,
    throttle,
)
from app.config import get_settings
from app.db import Business, User, get_db
from app.routers.auth import _username_from_email
from app.schemas import (
    AuthResponse,
    EmailActionResponse,
    ForgotPasswordEmailRequest,
    LoginRequest,
    NewAccount,
    PublicBusiness,
    RegisterPendingResponse,
    ResendVerificationRequest,
    SessionOut,
    UserOut,
)
from app.services.email import send_password_reset_email, send_verification_email

router = APIRouter(prefix="/api", tags=["chat page"])

_PUBLIC_FIELDS = set(PublicBusiness.model_fields)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _business_by_slug(db: Session, slug: str) -> Business:
    business = db.scalar(select(Business).where(Business.slug == slug))
    if business is None:
        raise HTTPException(status_code=404, detail="This assistant does not exist.")
    return business


def _response(user: User) -> AuthResponse:
    return AuthResponse(
        access_token=create_access_token(user.id),
        user=UserOut.model_validate(user),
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
        select(User).where(
            User.business_id == business.id,
            or_(User.email == body.username, User.username == body.username),
        )
    )
    if not check_credentials(user, body.password):
        throttle.fail(key)
        raise HTTPException(status_code=401, detail="Incorrect Gmail/username or password.")
    assert user is not None
    if not user.email_verified:
        raise HTTPException(
            status_code=403,
            detail="Please verify your Gmail address first. Check your inbox and click the Verify button.",
        )
    throttle.clear(key)
    return _response(user)


@router.post("/public/{slug}/register", response_model=RegisterPendingResponse, status_code=201)
def public_register(slug: str, body: NewAccount, db: Session = Depends(get_db)):
    """Self sign-up for chat users with Gmail verification link."""
    business = _business_by_slug(db, slug)
    taken = HTTPException(status_code=409, detail="That Gmail address is already registered.")
    if db.scalar(select(User.id).where(User.business_id == business.id, User.email == body.email)):
        raise taken

    username = _username_from_email(db, body.email, body.username, business_id=business.id)
    token = generate_email_token()
    user = User(
        business_id=business.id,
        username=username,
        email=body.email,
        email_verified=False,
        email_verify_token_hash=hash_email_token(token),
        email_verify_expires_at=_now() + timedelta(hours=24),
        role="member",
        password_hash=hash_password(body.password),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise taken from None

    base = get_settings().app_base_url.rstrip("/")
    verify_url = f"{base}/#/chat/{slug}?verify={token}"
    try:
        sent = send_verification_email(body.email, verify_url, app_name=business.bot_name)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Account created, but failed to send Gmail verification: {exc}")

    msg = (
        f"Verification email sent to {body.email}. Open your Gmail and click the Verify button."
        if sent
        else f"SMTP is not configured yet in backend/.env. Check the backend terminal for the verification link for {body.email}."
    )
    return RegisterPendingResponse(message=msg, email=body.email, email_sent=sent)


@router.post("/public/{slug}/resend-verification", response_model=EmailActionResponse)
def public_resend_verification(
    slug: str,
    body: ResendVerificationRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    business = _business_by_slug(db, slug)
    key = throttle.key(request, f"{slug}:resend", body.email)
    throttle.check(key)
    user = db.scalar(select(User).where(User.business_id == business.id, User.email == body.email))
    if user is None or user.email_verified:
        return EmailActionResponse(
            message="If that Gmail has an unverified account, a fresh verification email has been sent."
        )
    token = generate_email_token()
    user.email_verify_token_hash = hash_email_token(token)
    user.email_verify_expires_at = _now() + timedelta(hours=24)
    db.commit()

    base = get_settings().app_base_url.rstrip("/")
    verify_url = f"{base}/#/chat/{slug}?verify={token}"
    try:
        sent = send_verification_email(body.email, verify_url, app_name=business.bot_name)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Could not send verification email: {exc}")
    msg = (
        f"A new verification email was sent to {body.email}."
        if sent
        else "SMTP is not configured in backend/.env. Check the backend terminal for the verification link."
    )
    return EmailActionResponse(message=msg, email_sent=sent)


@router.post("/public/{slug}/forgot-password", response_model=EmailActionResponse)
def public_forgot_password(
    slug: str,
    body: ForgotPasswordEmailRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    """Sends a password reset link to a chat user's Gmail address."""
    business = _business_by_slug(db, slug)
    key = throttle.key(request, f"{slug}:forgot", body.email)
    throttle.check(key)
    user = db.scalar(select(User).where(User.business_id == business.id, User.email == body.email))
    sent = True
    if user is not None:
        token = generate_email_token()
        user.reset_token_hash = hash_email_token(token)
        user.reset_token_expires_at = _now() + timedelta(hours=1)
        db.commit()
        base = get_settings().app_base_url.rstrip("/")
        reset_url = f"{base}/#/chat/{slug}?reset={token}"
        try:
            sent = send_password_reset_email(body.email, reset_url, app_name=business.bot_name)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=502, detail=f"Could not send password reset email: {exc}")

    msg = (
        f"If an account exists for {body.email}, a password reset link has been sent to your Gmail."
        if sent
        else "SMTP is not configured in backend/.env. Check the backend terminal for the password reset link."
    )
    return EmailActionResponse(message=msg, email_sent=sent)


@router.get("/session", response_model=SessionOut)
def session(ctx: AuthContext = Depends(get_context)):
    """Who the token belongs to, plus the branding of their assistant. Works for any role."""
    return SessionOut(
        user=ctx.user,
        business=PublicBusiness(**ctx.business.model_dump(include=_PUBLIC_FIELDS)),
    )
