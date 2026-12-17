import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import { api, streamChat } from "../api";
import { copyText } from "../brand";
import type { Branding, ChatMessage, ConversationSummary } from "../types";

interface Props {
  branding: Branding;
  /** Managers see setup hints in errors; chat users get a plain message. */
  audience: "manager" | "member";
  messages: ChatMessage[];
  onMessages: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  conversationId?: string | null;
  onConversationCreated?: (conversation: ConversationSummary) => void;
  onConversationActivity?: () => void;
  onBusyChange?: (busy: boolean) => void;
}

export default function ChatWindow({
  branding,
  audience,
  messages,
  onMessages,
  conversationId = null,
  onConversationCreated,
  onConversationActivity,
  onBusyChange,
}: Props) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editInput, setEditInput] = useState("");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);
  useEffect(() => {
    const textarea = inputRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  }, [input]);
  useEffect(() => {
    if (editingIndex !== null) editInputRef.current?.focus();
  }, [editingIndex]);
  useEffect(() => {
    setInput("");
    setEditingIndex(null);
    setEditInput("");
  }, [conversationId]);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const patchLast = (fn: (m: ChatMessage) => ChatMessage) =>
    onMessages((prev) => (prev.length ? [...prev.slice(0, -1), fn(prev[prev.length - 1])] : prev));

  const failure = (message: string) =>
    audience === "manager"
      ? `Couldn't get an answer: ${message}. Check that the model server is running and both models are available.`
      : "Sorry, I couldn't answer that just now. Please try again in a moment.";

  async function send(override?: string, replaceIndex?: number) {
    const text = (override ?? input).trim();
    if (!text || busy) return;

    const historyMessages = replaceIndex === undefined ? messages : messages.slice(0, replaceIndex);
    const history = historyMessages.filter((m) => !m.error);
    if (replaceIndex === undefined) setInput("");
    else {
      setEditingIndex(null);
      setEditInput("");
    }
    onMessages((prev) =>
      replaceIndex === undefined
        ? [...prev, { role: "user", content: text }, { role: "assistant", content: "", sources: [] }]
        : [...prev.slice(0, replaceIndex), { role: "user", content: text }, { role: "assistant", content: "", sources: [] }],
    );

    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    let activeConversationId = conversationId;
    try {
      if (!activeConversationId && onConversationCreated) {
        const conversation = await api.createConversation(text.slice(0, 160) || "New chat");
        activeConversationId = conversation.id;
        onConversationCreated(conversation);
      }
      await streamChat(
        text,
        history,
        {
          onSources: (sources) => patchLast((m) => ({ ...m, sources })),
          onToken: (token) => patchLast((m) => ({ ...m, content: m.content + token })),
          onError: (message) => patchLast((m) => ({ ...m, error: true, content: failure(message) })),
        },
        controller.signal,
        activeConversationId ?? undefined,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        patchLast((m) => ({ ...m, error: true, content: failure(err instanceof Error ? err.message : "") }));
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      if (activeConversationId) onConversationActivity?.();
    }
  }

  function editQuestion(index: number, content: string) {
    setEditingIndex(index);
    setEditInput(content);
  }

  async function copyMessage(index: number, content: string) {
    if (await copyText(content)) {
      setCopiedIndex(index);
      window.setTimeout(() => setCopiedIndex(null), 1800);
    }
  }

  function cancelEdit() {
    setEditingIndex(null);
    setEditInput("");
  }

  function onEditKeyDown(e: KeyboardEvent<HTMLTextAreaElement>, index: number) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(editInput, index);
    }
    if (e.key === "Escape") cancelEdit();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  const welcome = branding.welcome_message || `Hi, I'm ${branding.bot_name}. Ask me about ${branding.name}.`;

  return (
    <section className="panel chat">
      <div className={`messages${messages.length === 0 ? " is-empty" : ""}`} aria-live="polite">
        {messages.length === 0 && (
          <div className="empty-chat">
            <div className="assistant-mark" aria-hidden="true">{branding.bot_name.slice(0, 1).toUpperCase()}</div>
            <div className="empty-chat-copy">
              <p className="eyebrow">{branding.name} assistant</p>
              <h1>How can I help?</h1>
              <p>{welcome}</p>
            </div>
            {branding.starter_questions.length > 0 && (
              <div className="starters" aria-label="Suggested questions">
                {branding.starter_questions.map((q) => (
                  <button key={q} className="chip" onClick={() => void send(q)} disabled={busy}>
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((m, i) => {
          const isLast = i === messages.length - 1;
          const previousMessage = messages[i - 1];
          return (
            <article key={i} className={`msg msg-${m.role}${m.error ? " is-error" : ""}`}>
              {m.role === "user" ? (
                <>
                  {editingIndex === i ? (
                    <>
                      <div className="user-message-bubble is-editing">
                        <textarea
                          ref={editInputRef}
                          className="user-message-edit"
                          rows={2}
                          value={editInput}
                          onChange={(e) => setEditInput(e.target.value)}
                          onKeyDown={(e) => onEditKeyDown(e, i)}
                          aria-label="Edit your question"
                        />
                      </div>
                      <div className="message-actions">
                        <button className="message-action" onClick={cancelEdit}>Cancel</button>
                        <button
                          className="message-action message-action-primary"
                          onClick={() => void send(editInput, i)}
                          disabled={busy || !editInput.trim()}
                        >
                          Update
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="user-message-bubble"><p>{m.content}</p></div>
                      <div className="message-actions">
                        <button
                          className="message-action"
                          onClick={() => editQuestion(i, m.content)}
                          disabled={busy}
                          aria-label={`Edit question: ${m.content}`}
                          title="Edit question"
                        >
                          <svg viewBox="0 0 16 16" aria-hidden="true">
                            <path d="m10.9 2.1 3 3M2.5 13.5l.8-3.2L11.8 1.8a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2l-8.5 8.5-3.2.8Z" />
                          </svg>
                          <span>Edit</span>
                        </button>
                        <button
                          className="message-action"
                          onClick={() => void copyMessage(i, m.content)}
                          aria-label={`Copy question: ${m.content}`}
                          title="Copy question"
                        >
                          {copiedIndex === i ? (
                            <span className="copied-label">Copied</span>
                          ) : (
                            <>
                              <svg viewBox="0 0 16 16" aria-hidden="true">
                                <rect x="5.5" y="1.5" width="9" height="10" rx="1.5" />
                                <path d="M10.5 12.5v1a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h1" />
                              </svg>
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  )}
                </>
              ) : m.content === "" && busy && isLast ? (
                <p className="pending">Searching the documents…</p>
              ) : (
                <ReactMarkdown>{m.content}</ReactMarkdown>
              )}
              {m.sources && m.sources.length > 0 && !m.error && (
                <details className="sources">
                  <summary>{m.sources.length} sources</summary>
                  <ol>
                    {m.sources.map((s, j) => (
                      <li key={j}>
                        <span className="source-file">
                          {s.filename}
                          {s.page != null && `, page ${s.page}`}
                        </span>
                        <span className="source-snippet">{s.snippet}</span>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {m.role === "assistant" && m.content && !busy && (
                <div className="message-actions assistant-message-actions">
                  {m.error ? (
                    <button
                      className="message-action"
                      onClick={() => {
                        const question = previousMessage;
                        if (question?.role === "user") void send(question.content, i - 1);
                      }}
                      disabled={previousMessage?.role !== "user"}
                    >
                      Retry
                    </button>
                  ) : (
                    <button
                      className="message-action"
                      onClick={() => void copyMessage(i, m.content)}
                      aria-label="Copy response"
                      title="Copy response"
                    >
                      {copiedIndex === i ? "Copied" : "Copy"}
                    </button>
                  )}
                  {!m.error && isLast && previousMessage?.role === "user" && (
                    <button
                      className="message-action"
                      onClick={() => void send(previousMessage.content, i - 1)}
                    >
                      Regenerate
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
        <div ref={endRef} />
      </div>

      <div className="composer">
        <div className="composer-fields">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={`Message ${branding.bot_name}`}
            aria-label="Your question"
          />
          {busy ? (
            <button
              className="btn btn-ghost composer-stop"
              onClick={() => abortRef.current?.abort()}
              aria-label="Stop generating"
            >
              Stop
            </button>
          ) : (
            <button
              className="btn composer-send"
              onClick={() => void send()}
              disabled={!input.trim()}
              aria-label="Send message"
              title="Send message"
            >
              <span aria-hidden="true">↑</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
