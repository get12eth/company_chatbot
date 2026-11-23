from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import AuthContext, hash_password, require_manager
from app.db import User, get_db
from app.schemas import NewAccount, PasswordReset, UserOut

router = APIRouter(prefix="/api/members", tags=["document manager"])


def _member_or_404(db: Session, ctx: AuthContext, user_id: str) -> User:
    user = db.get(User, user_id)
    if user is None or user.business_id != ctx.business.id or user.role != "member":
        raise HTTPException(status_code=404, detail="Member not found.")
    return user


@router.get("", response_model=list[UserOut])
def list_members(ctx: AuthContext = Depends(require_manager), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(User).where(User.business_id == ctx.business.id).order_by(User.created_at)
    )
    return [UserOut.model_validate(u) for u in rows]


@router.post("", response_model=UserOut, status_code=201)
def create_member(
    body: NewAccount, ctx: AuthContext = Depends(require_manager), db: Session = Depends(get_db)
):
    user = User(
        business_id=ctx.business.id,
        username=body.username,
        role="member",
        password_hash=hash_password(body.password),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That username is already used here.") from None
    return UserOut.model_validate(user)


@router.put("/{user_id}/password", status_code=204)
def reset_password(
    user_id: str,
    body: PasswordReset,
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    user = _member_or_404(db, ctx, user_id)
    user.password_hash = hash_password(body.password)
    db.commit()
    return Response(status_code=204)


@router.delete("/{user_id}", status_code=204)
def delete_member(
    user_id: str, ctx: AuthContext = Depends(require_manager), db: Session = Depends(get_db)
):
    db.delete(_member_or_404(db, ctx, user_id))
    db.commit()
    return Response(status_code=204)
