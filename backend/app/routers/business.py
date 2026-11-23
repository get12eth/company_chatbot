from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth import AuthContext, require_manager
from app.db import Business, get_db
from app.schemas import BusinessOut, BusinessSettings

router = APIRouter(prefix="/api/business", tags=["document manager"])


@router.get("", response_model=BusinessOut)
def get_business(ctx: AuthContext = Depends(require_manager)):
    return ctx.business


@router.put("", response_model=BusinessOut)
def update_business(
    body: BusinessSettings,
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    business = db.get(Business, ctx.business.id)
    for field, value in body.model_dump().items():
        setattr(business, field, value)
    db.commit()
    return BusinessOut.model_validate(business)
