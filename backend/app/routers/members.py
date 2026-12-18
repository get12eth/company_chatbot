from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import AuthContext, require_manager
from app.db import User, get_db
from app.schemas import UserOut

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


@router.delete("/{user_id}", status_code=204)
def delete_member(
    user_id: str, ctx: AuthContext = Depends(require_manager), db: Session = Depends(get_db)
):
    db.delete(_member_or_404(db, ctx, user_id))
    db.commit()
    return Response(status_code=204)
