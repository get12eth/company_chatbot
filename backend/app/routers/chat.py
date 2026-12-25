import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import AuthContext, chat_rate_limiter, get_context
from app.db import Conversation, Feedback, get_db, session_scope
from app.schemas import (
    ChatRequest,
    ConversationCreate,
    ConversationOut,
    ConversationSummary,
    SummarizeOut,
    SummarizeRequest,
)
from app.services.rag import generate_chat_title, stream_rag, summarize_messages

router = APIRouter(prefix="/api", tags=["chat"])


def _owned_conversation(db: Session, ctx: AuthContext, conversation_id: str) -> Conversation:
    conversation = db.scalar(
        select(Conversation).where(
            Conversation.id == conversation_id,
            Conversation.business_id == ctx.business.id,
            Conversation.user_id == ctx.user.id,
        )
    )
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return conversation


@router.get("/conversations", response_model=list[ConversationSummary])
def list_conversations(ctx: AuthContext = Depends(get_context), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Conversation)
        .where(
            Conversation.business_id == ctx.business.id,
            Conversation.user_id == ctx.user.id,
        )
        .order_by(Conversation.updated_at.desc())
    )
    return list(rows)


@router.post("/conversations", response_model=ConversationSummary, status_code=201)
def create_conversation(
    body: ConversationCreate,
    ctx: AuthContext = Depends(get_context),
    db: Session = Depends(get_db),
):
    conversation = Conversation(
        business_id=ctx.business.id,
        user_id=ctx.user.id,
        title=body.title.strip()[:160] or "New chat",
    )
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return conversation


@router.get("/conversations/{conversation_id}", response_model=ConversationOut)
def get_conversation(
    conversation_id: str,
    ctx: AuthContext = Depends(get_context),
    db: Session = Depends(get_db),
):
    return _owned_conversation(db, ctx, conversation_id)


@router.patch("/conversations/{conversation_id}", response_model=ConversationSummary)
def rename_conversation(
    conversation_id: str,
    body: ConversationCreate,
    ctx: AuthContext = Depends(get_context),
    db: Session = Depends(get_db),
):
    conversation = _owned_conversation(db, ctx, conversation_id)
    conversation.title = body.title.strip()[:160] or "New chat"
    db.commit()
    db.refresh(conversation)
    return conversation


@router.delete("/conversations/{conversation_id}", status_code=204)
def delete_conversation(
    conversation_id: str,
    ctx: AuthContext = Depends(get_context),
    db: Session = Depends(get_db),
):
    db.delete(_owned_conversation(db, ctx, conversation_id))
    db.commit()
    return Response(status_code=204)


def _append_user_message(
    business_id: str, user_id: str, conversation_id: str, body: ChatRequest
) -> None:
    """Persist the user's prompt before streaming starts. Blocking; run via asyncio.to_thread."""
    with session_scope() as db:
        conversation = db.scalar(
            select(Conversation).where(
                Conversation.id == conversation_id,
                Conversation.business_id == business_id,
                Conversation.user_id == user_id,
            )
        )
        if conversation is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        history = [message.model_dump(exclude_none=True) for message in body.history]
        conversation.messages = [*history, {"role": "user", "content": body.message}]
        if not body.history:
            conversation.title = body.message[:160]
        db.commit()


def _append_assistant_message(
    business_id: str,
    user_id: str,
    conversation_id: str | None,
    question: str,
    answer: str,
    sources: list,
    followups: list[str],
    failed: bool,
    unanswered: bool,
) -> None:
    """Persist the assistant's streamed reply and log unanswered questions.
    Blocking; run via asyncio.to_thread."""
    with session_scope() as history_db:
        msg_index: int | None = None
        if conversation_id:
            saved = history_db.scalar(
                select(Conversation).where(
                    Conversation.id == conversation_id,
                    Conversation.business_id == business_id,
                    Conversation.user_id == user_id,
                )
            )
            if saved is not None:
                msg_index = len(saved.messages)
                saved.messages = [
                    *saved.messages,
                    {
                        "role": "assistant",
                        "content": answer
                        if not failed
                        else "Sorry, I couldn't answer that just now. Please try again in a moment.",
                        "sources": sources,
                        "followups": followups,
                        "error": failed,
                    },
                ]

        if unanswered and not failed and answer:
            history_db.add(
                Feedback(
                    business_id=business_id,
                    user_id=user_id,
                    conversation_id=conversation_id,
                    message_index=msg_index,
                    question=question,
                    answer=answer,
                    rating="unanswered",
                )
            )

        history_db.commit()


def _set_generated_title(
    business_id: str, user_id: str, conversation_id: str, fallback_title: str, new_title: str
) -> None:
    """Update the conversation title if the user hasn't manually renamed it."""
    with session_scope() as db:
        conv = db.scalar(
            select(Conversation).where(
                Conversation.id == conversation_id,
                Conversation.business_id == business_id,
                Conversation.user_id == user_id,
            )
        )
        if conv is not None and conv.title == fallback_title:
            conv.title = new_title
            db.commit()


async def _auto_title_conversation(
    business_id: str,
    user_id: str,
    conversation_id: str,
    fallback_title: str,
    question: str,
    answer: str,
) -> None:
    title = await generate_chat_title(question, answer)
    if title:
        await asyncio.to_thread(
            _set_generated_title, business_id, user_id, conversation_id, fallback_title, title
        )


@router.post("/chat")
async def chat(
    body: ChatRequest,
    request: Request,
    ctx: AuthContext = Depends(get_context),
):
    """Open to every signed-in person of the business: members and the manager."""
    chat_rate_limiter.check(request, ctx.user.id)
    if body.conversation_id:
        await asyncio.to_thread(
            _append_user_message,
            ctx.business.id,
            ctx.user.id,
            body.conversation_id,
            body,
        )

    async def event_stream():
        answer = ""
        sources = []
        followups: list[str] = []
        failed = False
        unanswered = False
        try:
            async for event in stream_rag(ctx.business, body.message, body.history):
                if event["type"] == "token":
                    answer += event["content"]
                elif event["type"] == "sources":
                    sources = event["sources"]
                elif event["type"] == "followups":
                    followups = event["questions"]
                elif event["type"] == "done" and event.get("unanswered"):
                    unanswered = True
                elif event["type"] == "error":
                    failed = True
                yield json.dumps(event) + "\n"
        except Exception as exc:  # noqa: BLE001
            msg = str(exc) or exc.__class__.__name__
            answer = "Sorry, I couldn't answer that just now. Please try again in a moment."
            failed = True
            yield json.dumps({"type": "error", "message": msg}) + "\n"
        finally:
            if body.conversation_id or unanswered:
                await asyncio.to_thread(
                    _append_assistant_message,
                    ctx.business.id,
                    ctx.user.id,
                    body.conversation_id,
                    body.message,
                    answer,
                    sources,
                    followups,
                    failed,
                    unanswered,
                )
            if body.conversation_id and not body.history and not failed and answer.strip():
                asyncio.create_task(
                    _auto_title_conversation(
                        ctx.business.id,
                        ctx.user.id,
                        body.conversation_id,
                        body.message[:160],
                        body.message,
                        answer,
                    )
                )

    # NDJSON: one JSON event per line, easy to parse with fetch + ReadableStream.
    return StreamingResponse(
        event_stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/chat/summarize", response_model=SummarizeOut)
async def summarize_chat(
    body: SummarizeRequest,
    ctx: AuthContext = Depends(get_context),
):
    payload = [m.model_dump() for m in body.messages]
    try:
        summary = await run_in_threadpool(summarize_messages, ctx.business, payload)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"Could not summarize conversation: {exc}")
    return SummarizeOut(summary=summary)
