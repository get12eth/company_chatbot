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
        "snippet": snippet[:240] + ("…" if len(snippet) > 240 else ""),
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
    """Yields events: sources -> token* -> done."""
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
            cached_sources, cached_answer = cached
            yield {"type": "sources", "sources": cached_sources}
            yield {"type": "token", "content": cached_answer}
            yield {"type": "done"}
            return

    if chat_history and _needs_contextualization(message):
        # Keep only the last 2 turns (4 messages) so query rewriting stays focused on the current topic.
        rewritten = await contextualize_chain.ainvoke(
            {"input": message, "chat_history": chat_history[-4:]}
        )
        question = rewritten.strip() or message

    #Embedding the question and the pgvector query are blocking calls, so run them off the event loop.
    docs = await asyncio.to_thread(search_chunks, business.id, question, business.top_k)

    sources = [_source(d) for d in docs] if business.show_sources else []
    yield {"type": "sources", "sources": sources}

    if not docs:
        yield {"type": "token", "content": business.fallback_message or DEFAULT_FALLBACK}
        yield {"type": "done"}
        return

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
        if cache_key is not None:
            answer_parts.append(token)
        yield {"type": "token", "content": token}

    if cache_key is not None and answer_parts:
        answer_cache.set(cache_key, (sources, "".join(answer_parts)))
    yield {"type": "done"}
