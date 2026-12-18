import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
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
  onNewChat?: () => void;
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);

  async function copyCode() {
    const text = preRef.current?.innerText ?? "";
    if (text && (await copyText(text))) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span>Code</span>
        <button type="button" className="code-copy-btn" onClick={() => void copyCode()}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre ref={preRef}>{children}</pre>
    </div>
  );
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
  onNewChat,
}: Props) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editInput, setEditInput] = useState("");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (nearBottom || busy) {
      endRef.current?.scrollIntoView({ block: "end", behavior: busy ? "auto" : "smooth" });
    }
  }, [messages, busy]);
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
  useEffect(() => {
    if (!plusMenuOpen) return;
    const close = () => setPlusMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [plusMenuOpen]);

  async function handleFileUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setUploadStatus(`Uploading ${list.length} ${list.length === 1 ? "file" : "files"}…`);
    try {
      const res = await api.uploadDocuments(list);
      if (res.errors.length > 0 && res.ingested.length === 0) {
        setUploadStatus(`Upload failed: ${res.errors[0].detail}`);
      } else {
        setUploadStatus(
          `Uploaded ${res.ingested.length} ${res.ingested.length === 1 ? "document" : "documents"}.`,
        );
      }
    } catch (err) {
      setUploadStatus(err instanceof Error ? err.message : "Could not upload files.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
      window.setTimeout(() => setUploadStatus(null), 4000);
    }
  }

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    setShowScrollBtn(el.scrollHeight - el.scrollTop - el.clientHeight > 160);
  }

  function scrollToBottom() {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }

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

  const welcome = branding.welcome_message || `Hi, I'm ${branding.bot_name}. Ask me anything about ${branding.name}.`;
  const botInitial = branding.bot_name.slice(0, 1).toUpperCase();

  return (
    <section className="panel chat">
      <div
        ref={listRef}
        onScroll={handleScroll}
        className={`messages${messages.length === 0 ? " is-empty" : ""}`}
        aria-live="polite"
      >
        {messages.length === 0 && (
          <div className="empty-chat">
            <div className="assistant-mark" aria-hidden="true">
              {botInitial}
            </div>
            <div className="empty-chat-copy">
              <p className="eyebrow">{branding.name} assistant</p>
              <h1>How can I help you today?</h1>
              <p>{welcome}</p>
            </div>
            {branding.starter_questions.length > 0 && (
              <div className="starters" aria-label="Suggested questions">
                {branding.starter_questions.map((q) => (
                  <button key={q} className="chip" onClick={() => void send(q)} disabled={busy}>
                    <span className="chip-text">{q}</span>
                    <span className="chip-arrow" aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((m, i) => {
          const isLast = i === messages.length - 1;
          const isStreaming = busy && isLast && m.role === "assistant";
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
                          Save &amp; resend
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
              ) : (
                <div className="assistant-row">
                  <div className={`assistant-avatar${isStreaming ? " is-pulsing" : ""}`} aria-hidden="true">
                    {botInitial}
                  </div>
                  <div className="assistant-body">
                    <div className="assistant-name">{branding.bot_name}</div>
                    {m.content === "" && isStreaming ? (
                      <div className="thinking" role="status">
                        <span className="thinking-dots" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>Searching documents…</span>
                      </div>
                    ) : (
                      <div className={`markdown-body${isStreaming ? " is-streaming" : ""}`}>
                        <ReactMarkdown
                          components={{
                            pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
                          }}
                        >
                          {m.content}
                        </ReactMarkdown>
                      </div>
                    )}
                    {m.sources && m.sources.length > 0 && !m.error && (
                      <details className="sources">
                        <summary>
                          <svg viewBox="0 0 16 16" aria-hidden="true">
                            <path d="M3.5 2.5h6l3 3v8a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" />
                            <path d="M9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5" />
                          </svg>
                          <span>
                            {m.sources.length} {m.sources.length === 1 ? "source" : "sources"}
                          </span>
                        </summary>
                        <div className="source-cards">
                          {m.sources.map((s, j) => (
                            <div className="source-card" key={j}>
                              <div className="source-card-head">
                                <span className="source-index">{j + 1}</span>
                                <span className="source-file">{s.filename}</span>
                                {s.page != null && <span className="source-page">p. {s.page}</span>}
                              </div>
                              <p className="source-snippet">{s.snippet}</p>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                    {m.content && !busy && (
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
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                              <path d="M2.5 8a5.5 5.5 0 1 1 1.4 3.7M2.5 12V8.5H6" />
                            </svg>
                            <span>Retry</span>
                          </button>
                        ) : (
                          <button
                            className="message-action"
                            onClick={() => void copyMessage(i, m.content)}
                            aria-label="Copy response"
                            title="Copy response"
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
                        )}
                        {!m.error && isLast && previousMessage?.role === "user" && (
                          <button
                            className="message-action"
                            onClick={() => void send(previousMessage.content, i - 1)}
                            title="Regenerate response"
                          >
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                              <path d="M2.5 8a5.5 5.5 0 1 1 1.4 3.7M2.5 12V8.5H6" />
                            </svg>
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </article>
          );
        })}
        <div ref={endRef} />
      </div>

      <div className="composer-wrap">
        {showScrollBtn && (
          <button
            type="button"
            className="scroll-bottom-btn"
            onClick={scrollToBottom}
            aria-label="Scroll to latest message"
            title="Scroll to bottom"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3v10M4 9l4 4 4-4" />
            </svg>
          </button>
        )}
        {uploadStatus && (
          <div className="upload-toast" role="status">
            {uploadStatus}
          </div>
        )}
        <div className="composer">
          <div className="composer-fields">
            <div className="composer-plus-wrap" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`composer-plus-btn${plusMenuOpen ? " is-open" : ""}`}
                onClick={() => setPlusMenuOpen((open) => !open)}
                aria-label="More actions"
                aria-expanded={plusMenuOpen}
                title="Add or start new"
                disabled={busy}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M8 3.2v9.6M3.2 8h9.6" />
                </svg>
              </button>
              {plusMenuOpen && (
                <div className="chat-popover-menu composer-popover" role="menu">
                  {audience === "manager" && (
                    <button
                      type="button"
                      className="chat-popover-item"
                      role="menuitem"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M12.2 7.4 7.1 12.5a3 3 0 0 1-4.2-4.2l5.7-5.7a2 2 0 1 1 2.8 2.8L5.7 11.1a1 1 0 0 1-1.4-1.4l4.9-4.9" />
                      </svg>
                      <span>Upload files</span>
                    </button>
                  )}
                  {onNewChat && (
                    <button
                      type="button"
                      className="chat-popover-item"
                      role="menuitem"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        onNewChat();
                      }}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M8 3.2v9.6M3.2 8h9.6" />
                      </svg>
                      <span>New chat</span>
                    </button>
                  )}
                  {messages.length > 0 && (
                    <button
                      type="button"
                      className="chat-popover-item"
                      role="menuitem"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        const transcript = messages
                          .map((m) => `${m.role === "user" ? "You" : branding.bot_name}: ${m.content}`)
                          .join("\n\n");
                        void copyText(transcript);
                        setUploadStatus("Conversation copied to clipboard.");
                        window.setTimeout(() => setUploadStatus(null), 2500);
                      }}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <rect x="5.5" y="1.5" width="9" height="10" rx="1.5" />
                        <path d="M10.5 12.5v1a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h1" />
                      </svg>
                      <span>Copy conversation</span>
                    </button>
                  )}
                </div>
              )}
              {audience === "manager" && (
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.txt,.md,.docx"
                  style={{ display: "none" }}
                  onChange={(e) => void handleFileUpload(e.target.files)}
                />
              )}
            </div>
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={`Ask ${branding.bot_name}…`}
              aria-label="Your question"
            />
            {busy ? (
              <button
                className="btn composer-stop"
                onClick={() => abortRef.current?.abort()}
                aria-label="Stop generating"
                title="Stop generating"
              >
                <span className="stop-square" aria-hidden="true" />
              </button>
            ) : (
              <button
                className="btn composer-send"
                onClick={() => void send()}
                disabled={!input.trim()}
                aria-label="Send message"
                title="Send message"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M8 12.5V3.5M4 7.5 8 3.5l4 4" />
                </svg>
              </button>
            )}
          </div>
          <div className="composer-footer">
            <span>Enter to send · Shift + Enter for new line</span>
            <span>Answers are grounded in {branding.name}&apos;s documents</span>
          </div>
        </div>
      </div>
    </section>
  );
}
