import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { Branding, ChatMessage, Conversation, ConversationSummary } from "../types";
import ChatWindow from "./ChatWindow";

interface Props {
  branding: Branding;
  audience: "manager" | "member";
}

function groupByDate(items: ConversationSummary[]): { label: string; items: ConversationSummary[] }[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;

  const buckets: Record<string, ConversationSummary[]> = {
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };

  for (const item of items) {
    const ts = new Date(item.updated_at || item.created_at).getTime();
    if (ts >= startOfToday) buckets.Today.push(item);
    else if (ts >= startOfToday - dayMs) buckets.Yesterday.push(item);
    else if (ts >= startOfToday - 7 * dayMs) buckets["Previous 7 days"].push(item);
    else buckets.Older.push(item);
  }

  return Object.entries(buckets)
    .filter(([, list]) => list.length > 0)
    .map(([label, list]) => ({ label, items: list }));
}

export default function ConversationChat({ branding, audience }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);

  const grouped = useMemo(() => groupByDate(conversations), [conversations]);

  const openConversation = useCallback(async (id: string) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const conversation: Conversation = await api.getConversation(id);
      setActiveConversationId(conversation.id);
      setMessages(conversation.messages);
      setHistoryOpen(false);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not load this conversation.");
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    try {
      setConversations(await api.listConversations());
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not load chat history.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    api
      .listConversations()
      .then(async (rows) => {
        if (cancelled) return;
        setConversations(rows);
        if (rows.length === 0) {
          setActiveConversationId(null);
          setMessages([]);
          return;
        }
        const latest = await api.getConversation(rows[0].id);
        if (!cancelled) {
          setActiveConversationId(latest.id);
          setMessages(latest.messages);
        }
      })
      .catch((err) => {
        if (!cancelled) setHistoryError(err instanceof Error ? err.message : "Could not load chat history.");
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function startNewChat() {
    setActiveConversationId(null);
    setMessages([]);
    setHistoryError(null);
    setHistoryOpen(false);
  }

  function onConversationCreated(conversation: ConversationSummary) {
    setActiveConversationId(conversation.id);
    setConversations((prev) => [conversation, ...prev.filter((item) => item.id !== conversation.id)]);
  }

  async function deleteConversation(id: string) {
    if (!window.confirm("Delete this conversation? This cannot be undone.")) return;
    try {
      await api.deleteConversation(id);
      const remaining = conversations.filter((item) => item.id !== id);
      setConversations(remaining);
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
        if (remaining[0]) void openConversation(remaining[0].id);
      }
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not delete this conversation.");
    }
  }

  return (
    <div
      className={`chat-layout${historyOpen ? " history-open" : ""}${sidebarCollapsed ? " sidebar-collapsed" : ""}`}
    >
      <div className="chat-history-mobilebar">
        <button className="btn btn-ghost" onClick={() => setHistoryOpen((open) => !open)}>
          <svg className="btn-icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
          </svg>
          {historyOpen ? "Close" : "Chats"}
        </button>
        <button className="btn btn-ghost" onClick={startNewChat} disabled={chatBusy || historyLoading}>
          New chat
        </button>
      </div>

      {historyOpen && (
        <div
          className="sidebar-scrim"
          onClick={() => setHistoryOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside className="conversation-sidebar" aria-label="Chat history">
        <div className="sidebar-top">
          <button
            className="new-chat-button"
            onClick={startNewChat}
            disabled={chatBusy || historyLoading}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3.2v9.6M3.2 8h9.6" />
            </svg>
            <span>New chat</span>
          </button>
          <button
            type="button"
            className="sidebar-toggle-btn"
            onClick={() => setSidebarCollapsed(true)}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="11" rx="2" />
              <path d="M6 2.5v11" />
            </svg>
          </button>
        </div>

        <div className="conversation-list">
          {historyLoading && conversations.length === 0 ? (
            <p className="conversation-empty">Loading chats…</p>
          ) : conversations.length === 0 ? (
            <p className="conversation-empty">Your conversations will appear here.</p>
          ) : (
            grouped.map((group) => (
              <div className="conversation-group" key={group.label}>
                <p className="conversation-heading">{group.label}</p>
                {group.items.map((conversation) => (
                  <div
                    className={`conversation-row${activeConversationId === conversation.id ? " is-active" : ""}`}
                    key={conversation.id}
                  >
                    <button
                      className="conversation-open"
                      onClick={() => void openConversation(conversation.id)}
                      title={conversation.title}
                      disabled={chatBusy || historyLoading}
                    >
                      <span>{conversation.title}</span>
                    </button>
                    <button
                      className="conversation-delete"
                      onClick={() => void deleteConversation(conversation.id)}
                      aria-label={`Delete conversation: ${conversation.title}`}
                      title="Delete chat"
                      disabled={chatBusy || historyLoading}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
        {historyError && <p className="conversation-error" role="alert">{historyError}</p>}
      </aside>

      <main className="main chat-main">
        {sidebarCollapsed && (
          <div className="sidebar-reopen-bar">
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Open sidebar"
              title="Open sidebar"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect x="2" y="2.5" width="12" height="11" rx="2" />
                <path d="M6 2.5v11" />
              </svg>
            </button>
            <button
              type="button"
              className="btn btn-ghost sidebar-quick-new"
              onClick={startNewChat}
              disabled={chatBusy || historyLoading}
            >
              + New chat
            </button>
          </div>
        )}
        <ChatWindow
          branding={branding}
          audience={audience}
          messages={messages}
          onMessages={(updater) => setMessages(updater)}
          conversationId={activeConversationId}
          onConversationCreated={onConversationCreated}
          onConversationActivity={() => void refreshConversations()}
          onBusyChange={setChatBusy}
        />
      </main>
    </div>
  );
}
