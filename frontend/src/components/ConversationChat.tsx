import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { Branding, ChatMessage, Conversation, ConversationSummary } from "../types";
import ChatWindow from "./ChatWindow";

interface Props {
  branding: Branding;
  audience: "manager" | "member";
}

export default function ConversationChat({ branding, audience }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);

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
    <div className={`chat-layout${historyOpen ? " history-open" : ""}`}>
      <div className="chat-history-mobilebar">
        <button className="btn btn-ghost" onClick={() => setHistoryOpen((open) => !open)}>
          {historyOpen ? "Close history" : "History"}
        </button>
        <button className="btn btn-ghost" onClick={startNewChat} disabled={chatBusy || historyLoading}>
          New chat
        </button>
      </div>
      <aside className="conversation-sidebar" aria-label="Chat history">
        <button className="new-chat-button" onClick={startNewChat} disabled={chatBusy || historyLoading}>
          <span aria-hidden="true">＋</span> New chat
        </button>
        <p className="conversation-heading">Recent chats</p>
        <div className="conversation-list">
          {historyLoading && conversations.length === 0 ? (
            <p className="conversation-empty">Loading chats…</p>
          ) : conversations.length === 0 ? (
            <p className="conversation-empty">Your previous chats will appear here.</p>
          ) : (
            conversations.map((conversation) => (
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
                  ×
                </button>
              </div>
            ))
          )}
        </div>
        {historyError && <p className="conversation-error" role="alert">{historyError}</p>}
      </aside>
      <main className="main chat-main">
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
