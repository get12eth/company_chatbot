import re
import secrets
import shutil
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import (
    AuthContext,
    check_credentials,
    create_access_token,
    generate_email_token,
    hash_email_token,
    hash_password,
    require_manager,
    throttle,
)
from app.config import get_settings
from app.db import Business, User, get_db
from app.schemas import (
    AuthResponse,
    EmailActionResponse,
    ForgotPasswordEmailRequest,
    LoginRequest,
    RegisterManager,
    RegisterPendingResponse,
    ResendVerificationRequest,
    ResetPasswordWithTokenRequest,
    UserOut,
    VerifyEmailRequest,
    VerifyEmailResponse,
)
from app.services.email import send_password_reset_email, send_verification_email

router = APIRouter(prefix="/api/auth", tags=["document manager"])


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _make_slug(db: Session, name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "assistant"
    while True:
        slug = f"{base}-{secrets.token_hex(2)}"
        if db.scalar(select(Business.id).where(Business.slug == slug)) is None:
            return slug


def _username_from_email(db: Session, email: str, preferred: str | None, business_id: str | None = None) -> str:
    base = preferred or re.sub(r"[^a-z0-9._-]+", "", email.split("@", 1)[0].lower())
    base = re.sub(r"^[^a-z0-9]+", "", base)[:24] or "user"
    if len(base) < 3:
        base = f"{base}usr"
    candidate = base[:32]
    while True:
        if business_id is None:
            exists = db.scalar(select(User.id).where(User.username == candidate, User.role == "manager"))
        else:
            exists = db.scalar(
                select(User.id).where(User.business_id == business_id, User.username == candidate)
            )
        if not exists:
            return candidate
        candidate = f"{base[:26]}-{secrets.token_hex(2)}"


def _response(user: User) -> AuthResponse:
    return AuthResponse(
        access_token=create_access_token(user.id),
        user=UserOut.model_validate(user),
    )


@router.post("/register", response_model=RegisterPendingResponse, status_code=201)
def register(body: RegisterManager, db: Session = Depends(get_db)):
    """Creates a manager account with Gmail and sends a verification email containing a Verify button."""
    taken = HTTPException(status_code=409, detail="That Gmail address is already registered.")
    if db.scalar(select(User.id).where(User.email == body.email, User.role == "manager")):
        raise taken

    username = _username_from_email(db, body.email, body.username, business_id=None)
    token = generate_email_token()
    business = Business(name=body.business_name.strip(), slug=_make_slug(db, body.business_name))
    user = User(
        business=business,
        username=username,
        email=body.email,
        email_verified=False,
        email_verify_token_hash=hash_email_token(token),
        email_verify_expires_at=_now() + timedelta(hours=24),
        role="manager",
        password_hash=hash_password(body.password),
    )
    db.add_all([business, user])
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise taken from None

    base = get_settings().app_base_url.rstrip("/")
    verify_url = f"{base}/#/verify-email?token={token}"
    try:
        sent = send_verification_email(body.email, verify_url, app_name=business.name)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Account created, but failed to send Gmail verification: {exc}")

    msg = (
        f"Verification email sent to {body.email}. Open your Gmail and click the Verify button."
        if sent
        else f"SMTP is not configured yet in backend/.env. Check the backend terminal for the verification link for {body.email}."
    )
    return RegisterPendingResponse(message=msg, email=body.email, email_sent=sent)


@router.post("/verify-email", response_model=VerifyEmailResponse)
def verify_email(body: VerifyEmailRequest, db: Session = Depends(get_db)):
    """Activates a manager or member account from the Verify button link sent to Gmail."""
    token_hash = hash_email_token(body.token)
    user = db.scalar(select(User).where(User.email_verify_token_hash == token_hash))
    if user is None:
        raise HTTPException(status_code=400, detail="Invalid or already-used verification link.")
    if user.email_verify_expires_at and user.email_verify_expires_at < _now():
        raise HTTPException(status_code=400, detail="Verification link has expired. Request a new one.")

    user.email_verified = True
    user.email_verify_token_hash = None
    user.email_verify_expires_at = None
    slug = user.business.slug if user.business else None
    role = user.role
    db.commit()
    return VerifyEmailResponse(
        message="Your Gmail is verified! You can now sign in.",
        role="manager" if role == "manager" else "member",
        slug=slug,
    )


@router.post("/resend-verification", response_model=EmailActionResponse)
def resend_manager_verification(
    body: ResendVerificationRequest, request: Request, db: Session = Depends(get_db)
):
    key = throttle.key(request, "dashboard:resend", body.email)
    throttle.check(key)
    user = db.scalar(select(User).where(User.email == body.email, User.role == "manager"))
    if user is None or user.email_verified:
        return EmailActionResponse(
            message="If that Gmail has an unverified account, a fresh verification email has been sent."
        )
    token = generate_email_token()
    user.email_verify_token_hash = hash_email_token(token)
    user.email_verify_expires_at = _now() + timedelta(hours=24)
    db.commit()

    base = get_settings().app_base_url.rstrip("/")
    verify_url = f"{base}/#/verify-email?token={token}"
    try:
        sent = send_verification_email(body.email, verify_url, app_name=user.business.name)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Could not send verification email: {exc}")
    msg = (
        f"A new verification email was sent to {body.email}."
        if sent
        else f"SMTP is not configured in backend/.env. Check the backend terminal for the verification link."
    )
    return EmailActionResponse(message=msg, email_sent=sent)


@router.post("/login", response_model=AuthResponse)
def login(body: LoginRequest, request: Request, db: Session = Depends(get_db)):
    """Dashboard sign-in using Gmail (or legacy username). Requires verified email."""
    key = throttle.key(request, "dashboard", body.username)
    throttle.check(key)
    user = db.scalar(
        select(User).where(
            User.role == "manager",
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


@router.post("/forgot-password", response_model=EmailActionResponse)
def forgot_manager_password(
    body: ForgotPasswordEmailRequest, request: Request, db: Session = Depends(get_db)
):
    """Sends a password reset link to the manager's Gmail address."""
    key = throttle.key(request, "dashboard:forgot", body.email)
    throttle.check(key)
    user = db.scalar(select(User).where(User.email == body.email, User.role == "manager"))
    sent = True
    if user is not None:
        token = generate_email_token()
        user.reset_token_hash = hash_email_token(token)
        user.reset_token_expires_at = _now() + timedelta(hours=1)
        db.commit()
        base = get_settings().app_base_url.rstrip("/")
        reset_url = f"{base}/#/reset-password?token={token}"
        try:
            sent = send_password_reset_email(body.email, reset_url, app_name=user.business.name)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=502, detail=f"Could not send password reset email: {exc}")

    msg = (
        f"If an account exists for {body.email}, a password reset link has been sent to your Gmail."
        if sent
        else "SMTP is not configured in backend/.env. Check the backend terminal for the password reset link."
    )
    return EmailActionResponse(message=msg, email_sent=sent)


@router.post("/reset-password", response_model=EmailActionResponse)
def reset_password_with_token(body: ResetPasswordWithTokenRequest, db: Session = Depends(get_db)):
    """Completes a password reset for a manager or member using the emailed token."""
    token_hash = hash_email_token(body.token)
    user = db.scalar(select(User).where(User.reset_token_hash == token_hash))
    if user is None:
        raise HTTPException(status_code=400, detail="Invalid or already-used password reset link.")
    if user.reset_token_expires_at and user.reset_token_expires_at < _now():
        raise HTTPException(status_code=400, detail="Password reset link has expired. Request a new one.")

    user.password_hash = hash_password(body.new_password)
    user.email_verified = True
    user.reset_token_hash = None
    user.reset_token_expires_at = None
    db.commit()
    return EmailActionResponse(message="Password updated! You can now sign in with your new password.")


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
