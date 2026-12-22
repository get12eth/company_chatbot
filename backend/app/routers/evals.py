import re
import time

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import AuthContext, require_manager
from app.db import EvalCase, get_db
from app.schemas import EvalCaseCreate, EvalCaseOut, EvalCaseResult, EvalRunOut
from app.services.rag import stream_rag

router = APIRouter(prefix="/api/evals", tags=["evaluation"])

_STOPWORDS = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have",
        "in", "is", "it", "of", "on", "or", "that", "the", "to", "was", "were", "with",
    }
)


def _content_tokens(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    filtered = {t for t in tokens if len(t) > 1 and t not in _STOPWORDS}
    return filtered or set(tokens)


def _score_answer(expected: str, actual: str) -> float:
    exp_tokens = _content_tokens(expected)
    if not exp_tokens:
        return 1.0 if actual.strip() else 0.0
    act_tokens = _content_tokens(actual)
    overlap = len(exp_tokens & act_tokens)
    return round(overlap / len(exp_tokens), 3)


@router.get("", response_model=list[EvalCaseOut])
def list_eval_cases(
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(EvalCase)
        .where(EvalCase.business_id == ctx.business.id)
        .order_by(EvalCase.created_at.desc())
    )
    return [EvalCaseOut.model_validate(r) for r in rows]


@router.post("", response_model=EvalCaseOut, status_code=201)
def create_eval_case(
    body: EvalCaseCreate,
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    case = EvalCase(
        business_id=ctx.business.id,
        question=body.question.strip(),
        expected_answer=body.expected_answer.strip(),
        expected_source=body.expected_source.strip(),
    )
    db.add(case)
    db.commit()
    db.refresh(case)
    return EvalCaseOut.model_validate(case)


@router.delete("/{case_id}", status_code=204)
def delete_eval_case(
    case_id: str,
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    case = db.scalar(
        select(EvalCase).where(EvalCase.id == case_id, EvalCase.business_id == ctx.business.id)
    )
    if case is None:
        raise HTTPException(status_code=404, detail="Evaluation case not found.")
    db.delete(case)
    db.commit()
    return Response(status_code=204)


@router.post("/run", response_model=EvalRunOut)
async def run_evaluation(
    ctx: AuthContext = Depends(require_manager),
    db: Session = Depends(get_db),
):
    """Run all saved Q&A test cases against the live RAG pipeline and report accuracy & latency."""
    cases = list(
        db.scalars(
            select(EvalCase)
            .where(EvalCase.business_id == ctx.business.id)
            .order_by(EvalCase.created_at.asc())
            .limit(50)
        )
    )
    if not cases:
        return EvalRunOut(
            total=0, passed=0, pass_rate=0.0, source_recall=None, avg_latency_ms=0, results=[]
        )

    results: list[EvalCaseResult] = []
    source_checked = 0
    source_hits = 0

    for case in cases:
        t0 = time.monotonic()
        answer_parts: list[str] = []
        retrieved_sources: list[str] = []
        async for event in stream_rag(ctx.business, case.question, []):
            if event["type"] == "token":
                answer_parts.append(event["content"])
            elif event["type"] == "sources":
                retrieved_sources = [s.get("filename", "") for s in event["sources"]]
        latency_ms = int((time.monotonic() - t0) * 1000)
        actual_answer = "".join(answer_parts).strip()

        score = _score_answer(case.expected_answer, actual_answer)
        source_hit: bool | None = None
        if case.expected_source.strip():
            source_checked += 1
            needle = case.expected_source.strip().lower()
            source_hit = any(needle in src.lower() for src in retrieved_sources)
            if source_hit:
                source_hits += 1

        passed = score >= 0.5 and (source_hit is not False)
        results.append(
            EvalCaseResult(
                id=case.id,
                question=case.question,
                expected_answer=case.expected_answer,
                expected_source=case.expected_source,
                actual_answer=actual_answer,
                retrieved_sources=list(dict.fromkeys(retrieved_sources)),
                answer_score=score,
                source_hit=source_hit,
                passed=passed,
                latency_ms=latency_ms,
            )
        )

    total = len(results)
    passed_count = sum(1 for r in results if r.passed)
    avg_latency = int(sum(r.latency_ms for r in results) / total)
    recall = round(source_hits / source_checked, 3) if source_checked > 0 else None

    return EvalRunOut(
        total=total,
        passed=passed_count,
        pass_rate=round(passed_count / total, 3),
        source_recall=recall,
        avg_latency_ms=avg_latency,
        results=results,
    )
