from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import AuthContext, get_context, require_manager
from app.db import Conversation, Feedback, User, get_db
from app.schemas import FeedbackItemOut, FeedbackSubmit, FeedbackSummaryOut

router = APIRouter(prefix="/api/feedback", tags=["feedback"])


@router.post("", status_code=204)
def submit_feedback(
    body: FeedbackSubmit,
    ctx: AuthContext = Depends(get_context),
    db: Session = Depends(get_db),
):
    """Record or update a thumbs-up / thumbs-down rating for an assistant reply."""
    existing: Feedback | None = None
    if body.conversation_id is not None and body.message_index is not None:
        existing = db.scalar(
            select(Feedback).where(
                Feedback.business_id == ctx.business.id,
                Feedback.user_id == ctx.user.id,
                Feedback.conversation_id == body.conversation_id,
                Feedback.message_index == body.message_index,
            )
        )

    if existing is not None:
        existing.rating = body.rating
        existing.question = body.question
        existing.answer = body.answer
    else:
        db.add(
            Feedback(
                business_id=ctx.business.id,
                user_id=ctx.user.id,
                conversation_id=body.conversation_id,
                message_index=body.message_index,
                question=body.question,
                answer=body.answer,
                rating=body.rating,
            )
        )

    # Persist rating on the conversation message so it stays highlighted on reload.
    if body.conversation_id is not None and body.message_index is not None:
        conv = db.scalar(
            select(Conversation).where(
                Conversation.id == body.conversation_id,
                Conversation.business_id == ctx.business.id,
                Conversation.user_id == ctx.user.id,
            )
        )
        if conv is not None and 0 <= body.message_index < len(conv.messages):
            updated_messages = list(conv.messages)
            msg = dict(updated_messages[body.message_index])
            if msg.get("role") == "assistant":
                msg["rating"] = body.rating
                updated_messages[body.message_index] = msg
                conv.messages = updated_messages

    db.commit()
    return Response(status_code=204)


@router.get("", response_model=FeedbackSummaryOut)
def list_feedback(
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    """Manager analytics view of ratings and unanswered questions."""
    counts_rows = db.execute(
        select(Feedback.rating, func.count(Feedback.id))
        .where(Feedback.business_id == ctx.business.id)
        .group_by(Feedback.rating)
    ).all()
    counts = {rating: int(count) for rating, count in counts_rows}

    rows = db.execute(
        select(Feedback, User.username)
        .join(User, User.id == Feedback.user_id)
        .where(Feedback.business_id == ctx.business.id)
        .order_by(Feedback.updated_at.desc())
        .limit(100)
    ).all()

    items = [
        FeedbackItemOut(
            id=fb.id,
            username=username,
            question=fb.question,
            answer=fb.answer,
            rating=fb.rating,  # type: ignore[arg-type]
            created_at=fb.updated_at,
        )
        for fb, username in rows
    ]
    return FeedbackSummaryOut(
        total_up=counts.get("up", 0),
        total_down=counts.get("down", 0),
        total_unanswered=counts.get("unanswered", 0),
        items=items,
    )


@router.delete("/{feedback_id}", status_code=204)
def delete_feedback(
    feedback_id: str,
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    item = db.scalar(
        select(Feedback).where(
            Feedback.id == feedback_id,
            Feedback.business_id == ctx.business.id,
        )
    )
    if item is None:
        raise HTTPException(status_code=404, detail="Feedback entry not found.")
    db.delete(item)
    db.commit()
    return Response(status_code=204)
