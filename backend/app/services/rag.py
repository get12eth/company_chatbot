import asyncio
from typing import Any, AsyncIterator

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder

from app.config import get_settings
from app.schemas import BusinessOut, HistoryMessage
from app.services.cache import get_answer_cache, get_doc_version, normalize_question
from app.services.llm import get_llm
from app.services.vectorstore import search_chunks


import re

GREETING_VOCAB = {"hi", "hello", "hey", "hola", "greetings", "there", "everyone", "team",
                  "good", "morning", "afternoon", "evening", "how", "are", "you", "assistant"}
THANKS = {"thanks", "thank you", "thanks a lot", "thank you so much", "thx", "ty", "thanks again"}
FAREWELLS = {"bye", "goodbye", "bye bye", "see you", "see you later", "see you soon",
             "good night", "take care", "have a nice day"}
IDENTITY = {"who are you", "what are you", "what is your name", "what can you do", "help"}

# Pronouns, deictics, and continuation cues that indicate a follow-up depends on prior turns.
_FOLLOWUP_CUES = frozenset(
    {
        "it", "its", "it's", "this", "that", "that's", "these", "those",
        "they", "them", "their", "theirs", "he", "him", "his", "she", "her", "hers",
        "same", "above", "previous", "earlier", "former", "latter",
        "more", "else", "also", "too", "either", "neither", "instead", "otherwise",
        "other", "another", "one", "ones",
    }
)
_CONTINUATION_STARTERS = ("and ", "but ", "or ", "so ", "also ", "what about ", "how about ")


def _needs_contextualization(message: str) -> bool:
    """Return True if a follow-up likely relies on prior chat history and needs rewriting."""
    lowered = message.strip().lower()
    if lowered.startswith(_CONTINUATION_STARTERS):
        return True
    words = re.findall(r"[a-z']+", lowered)
    # Very short questions ("Why?", "How much?", "For contractors?") almost always need context.
    if len(words) <= 4:
        return True
    return any(w in _FOLLOWUP_CUES for w in words)


#Step A: turn a follow-up ("What does it connect?") into a standalone question.

contextualize_prompt = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Given a chat history and the latest user question, formulate a standalone "
            "question that can be understood without the history. Do NOT answer it. "
            "Return only the question.",
        ),
        MessagesPlaceholder("chat_history"),
        ("human", "{input}"),
    ]
)
contextualize_chain = (
    contextualize_prompt
    | get_llm(0.0, get_settings().contextualize_llm_model)
    | StrOutputParser()
)

# Step B: answer from retrieved context, shaped by the business's own settings.
qa_prompt = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You are {bot_name}, the assistant for {business_name}.\n"
            "Tone: {tone}.\n"
            "{language_rule}\n"
            "{instructions}\n\n"
            "Answer the question using only the context below. Each excerpt is labeled with "
            "its source document (and page number when available). If the complete answer is "
            "spread across multiple documents, synthesize the relevant facts from all of them "
            "into a single coherent answer. Cite each source document (and page, if shown) "
            "when stating facts, and clearly distinguish between different documents if they "
            "cover different topics or contain conflicting information. "
            "If the context does not contain the answer, say you don't know. Never invent facts.\n\n"
            "Context:\n{context}",
        ),
        MessagesPlaceholder("chat_history"),
        ("human", "{input}"),
    ]
)

followup_prompt = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Suggest 3 short, specific follow-up questions (each under 12 words) a user might "
            "naturally ask next based on the user's question and the assistant's answer. "
            "{language_rule} "
            "Return ONLY the 3 complete questions, one per line, with no numbering, bullets, or extra text.",
        ),
        ("human", "Question: {question}\n\nAnswer: {answer}"),
    ]
)
followup_chain = (
    followup_prompt
    | get_llm(0.3, get_settings().contextualize_llm_model)
    | StrOutputParser()
)

title_prompt = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Generate a concise 3 to 5 word title for this conversation based on the user's "
            "question and the assistant's answer. Use the same language as the question. "
            "Return ONLY the title with no quotes, markdown, or trailing punctuation.",
        ),
        ("human", "Question: {question}\n\nAnswer: {answer}"),
    ]
)
title_chain = (
    title_prompt
    | get_llm(0.2, get_settings().contextualize_llm_model)
    | StrOutputParser()
)


async def generate_chat_title(question: str, answer: str) -> str | None:
    """Best-effort 3-5 word title for a new conversation."""
    try:
        raw = await title_chain.ainvoke(
            {"question": question[:500], "answer": answer[:800]}
        )
    except Exception:  # noqa: BLE001
        return None
    line = next((ln.strip() for ln in raw.splitlines() if ln.strip()), "")
    cleaned = re.sub(r"^(?:title\s*:\s*)", "", line, flags=re.IGNORECASE)
    cleaned = cleaned.strip(" \"'`*#_").rstrip(".!?:;")
    return cleaned[:80] if len(cleaned) >= 2 else None


def _parse_followups(raw: str) -> list[str]:
    questions: list[str] = []
    for line in raw.splitlines():
        cleaned = re.sub(r"^\s*(?:[-*•]+|\d+[.)])\s*", "", line).strip().strip("\"'")
        if len(cleaned) >= 8 and cleaned not in questions:
            if len(cleaned) > 240:
                cleaned = cleaned[:240].rsplit(" ", 1)[0].rstrip(",;:") + "?"
            questions.append(cleaned)
        if len(questions) == 3:
            break
    return questions

DEFAULT_FALLBACK = (
    "I couldn't find anything relevant in our documents. "
    "Try rephrasing your question, or ask the document manager to add the relevant files."
)


def small_talk_reply(message: str, business: BusinessOut) -> str | None:
    words = re.findall(r"[a-z']+", message.lower())
    if not words or len(words) > 6:
        return None
    text = " ".join(words)
    if text in FAREWELLS:
        return "Goodbye! Come back any time."
    if text in THANKS:
        return "You're welcome! Is there anything else I can help with?"
    if text in IDENTITY:
        return (f"I'm {business.bot_name}, the assistant for {business.name}. "
                f"I can answer questions, explain topics, and summarize information from {business.name}'s documents. "
                "You can ask follow-up questions, and I can show relevant sources when source display is enabled. "
                "I can't access information beyond this conversation and those documents.")
    # Only when every word is greeting vocabulary, so "hey, what is the leave policy?" still searches.
    if all(w in GREETING_VOCAB or w in business.bot_name.lower().split() for w in words):
        return business.welcome_message or f"Hello! I'm {business.bot_name}. How can I help?"
    return None


def _to_messages(history: list[HistoryMessage]) -> list[BaseMessage]:
    limit = get_settings().max_history_messages
    return [
        HumanMessage(content=m.content) if m.role == "user" else AIMessage(content=m.content)
        for m in history[-limit:]
    ]


def _format_docs(docs) -> str:
    formatted = []
    for i, d in enumerate(docs, start=1):
        filename = d.metadata.get("filename", "unknown")
        page = d.metadata.get("page")
        header = f"[{i}] Source: {filename}" + (f", page {page}" if page is not None else "")
        formatted.append(f"{header}\n{d.page_content}")
    return "\n\n".join(formatted)


def _source(doc) -> dict[str, Any]:
    snippet = " ".join(doc.page_content.split())
    return {
        "filename": doc.metadata.get("filename", "unknown"),
        "page": doc.metadata.get("page"),
        "chunk": doc.metadata.get("chunk"),
        "snippet": snippet[:240] + ("…" if len(snippet) > 240 else ""),
        "content": doc.page_content,
    }


def _business_cache_fingerprint(business: BusinessOut) -> tuple:
    return (
        business.bot_name,
        business.tone,
        business.language,
        business.instructions,
        business.top_k,
        business.temperature,
        business.show_sources,
    )


async def stream_rag(
    business: BusinessOut, message: str, history: list[HistoryMessage]
) -> AsyncIterator[dict[str, Any]]:
    """Yields events: status* -> sources -> token* -> followups? -> done."""
    chat_history = _to_messages(history)

    question = message

    reply = small_talk_reply(message, business)
    if reply is not None:
        yield {"type": "sources", "sources": []}
        yield {"type": "token", "content": reply}
        yield {"type": "done"}
        return

    answer_cache = get_answer_cache()
    cache_key: tuple | None = None
    if not chat_history and answer_cache.enabled:
        cache_key = (
            business.id,
            normalize_question(message),
            get_doc_version(business.id),
            _business_cache_fingerprint(business),
        )
        cached = answer_cache.get(cache_key)
        if cached is not None:
            cached_sources, cached_answer, cached_followups = cached
            yield {"type": "sources", "sources": cached_sources}
            yield {"type": "token", "content": cached_answer}
            if cached_followups:
                yield {"type": "followups", "questions": cached_followups}
            yield {"type": "done"}
            return

    if chat_history and _needs_contextualization(message):
        yield {"type": "status", "message": "Understanding your question…"}
        # Keep only the last 2 turns (4 messages) so query rewriting stays focused on the current topic.
        rewritten = await contextualize_chain.ainvoke(
            {"input": message, "chat_history": chat_history[-4:]}
        )
        question = rewritten.strip() or message

    yield {"type": "status", "message": "Searching documents…"}
    #Embedding the question and the pgvector query are blocking calls, so run them off the event loop.
    docs = await asyncio.to_thread(search_chunks, business.id, question, business.top_k)

    sources = [_source(d) for d in docs] if business.show_sources else []
    yield {"type": "sources", "sources": sources}

    if not docs:
        yield {"type": "token", "content": business.fallback_message or DEFAULT_FALLBACK}
        yield {"type": "done", "unanswered": True}
        return

    yield {"type": "status", "message": "Generating answer…"}
    qa_chain = qa_prompt | get_llm(business.temperature) | StrOutputParser()
    language_rule = (
        f"Always reply in {business.language}."
        if business.language
        else "Reply in the same language as the question."
    )
    answer_parts: list[str] = []
    async for token in qa_chain.astream(
        {
            "bot_name": business.bot_name,
            "business_name": business.name,
            "tone": business.tone,
            "language_rule": language_rule,
            "instructions": business.instructions,
            "context": _format_docs(docs),
            "chat_history": chat_history,
            "input": message,
        }
    ):
        answer_parts.append(token)
        yield {"type": "token", "content": token}

    full_answer = "".join(answer_parts).strip()
    followups: list[str] = []
    if full_answer:
        try:
            raw_followups = await followup_chain.ainvoke(
                {
                    "language_rule": language_rule,
                    "question": message,
                    "answer": full_answer[:1500],
                }
            )
            followups = _parse_followups(raw_followups)
        except Exception:  # noqa: BLE001 - follow-ups are best-effort and never break chat
            followups = []
    if followups:
        yield {"type": "followups", "questions": followups}

    if cache_key is not None and full_answer:
        answer_cache.set(cache_key, (sources, full_answer, followups))
    yield {"type": "done"}


summarize_prompt = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You summarize conversations accurately and concisely.\n"
            "{language_rule}\n"
            "Rules:\n"
            "- Summarize ONLY facts, policies, numbers, and conclusions stated in the conversation.\n"
            "- Do NOT add outside information or speculate.\n"
            "- Use 3 to 6 short markdown bullet points, followed by a 1-sentence **Key takeaway**.",
        ),
        ("human", "Conversation transcript:\n\n{transcript}\n\nSummary:"),
    ]
)


def summarize_messages(business: BusinessOut, messages: list[dict[str, str]]) -> str:
    """Produce an on-demand bullet-point summary of a chat conversation."""
    recent = messages[-24:]
    lines: list[str] = []
    total_chars = 0
    for msg in recent:
        role = "User" if msg.get("role") == "user" else business.bot_name
        content = (msg.get("content") or "").strip()
        if not content:
            continue
        entry = f"{role}: {content[:1500]}"
        if total_chars + len(entry) > 12000:
            break
        lines.append(entry)
        total_chars += len(entry)

    if not lines:
        return "Nothing to summarize yet."

    language_rule = (
        f"Write the summary in {business.language}."
        if business.language
        else "Write the summary in the same language as the conversation."
    )
    chain = summarize_prompt | get_llm(0.2) | StrOutputParser()
    return chain.invoke({"language_rule": language_rule, "transcript": "\n\n".join(lines)}).strip()
