import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import { exportChatAsMarkdown, exportChatAsPdf } from "../exportChat";
import { applyTheme, getCurrentTheme, type Theme } from "../theme";
import type { Branding, ChatMessage, Conversation, ConversationSummary } from "../types";
import ChatWindow from "./ChatWindow";

interface Props {
  branding: Branding;
  audience: "manager" | "member";
  username: string;
  onSignOut?: () => void;
  onOpenSettings?: () => void;
}

const PINNED_STORAGE_KEY = "rag_pinned_conversations";
const SIDEBAR_WIDTH_KEY = "rag_sidebar_width";
const DEFAULT_SIDEBAR_WIDTH = 264;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 440;

function loadSidebarWidth(): number {
  try {
    const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH && raw <= MAX_SIDEBAR_WIDTH) return raw;
  } catch {
    /* ignore */
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function loadPinned(): string[] {
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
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

export default function ConversationChat({
  branding,
  audience,
  username,
  onSignOut,
  onOpenSettings,
}: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(loadSidebarWidth);
  const layoutRef = useRef<HTMLDivElement>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);

  // Search chats
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Pin, Rename, 3-dots menu
  const [pinnedIds, setPinnedIds] = useState<string[]>(loadPinned);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Bottom settings menu & theme
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(getCurrentTheme);

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next, true);
    setTheme(next);
  }

  useEffect(() => {
    try {
      localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(pinnedIds));
    } catch {
      /* ignore storage quota errors */
    }
  }, [pinnedIds]);

  useEffect(() => {
    if (!isResizing) return;
    const onMove = (e: MouseEvent) => {
      const offsetLeft = layoutRef.current?.getBoundingClientRect().left ?? 0;
      const next = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, e.clientX - offsetLeft));
      setSidebarWidth(next);
    };
    const onUp = () => {
      setIsResizing(false);
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [isResizing]);

  useEffect(() => {
    if (isResizing) return;
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      /* ignore */
    }
  }, [sidebarWidth, isResizing]);

  // Close menus on outside click
  useEffect(() => {
    if (!menuOpenId && !settingsOpen) return;
    const close = () => {
      setMenuOpenId(null);
      setSettingsOpen(false);
    };
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menuOpenId, settingsOpen]);

  // Ctrl+Shift+K shortcut for Search chats
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSidebarCollapsed(false);
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 40);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
  );

  useEffect(() => {
    const title = activeConversation?.title?.trim();
    document.title = title ? `${title} - ${branding.bot_name}` : branding.bot_name;
    return () => {
      document.title = branding.bot_name;
    };
  }, [activeConversation?.title, branding.bot_name]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, searchQuery]);

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const pinnedList = useMemo(
    () => filteredConversations.filter((c) => pinnedSet.has(c.id)),
    [filteredConversations, pinnedSet],
  );
  const unpinnedGrouped = useMemo(
    () => groupByDate(filteredConversations.filter((c) => !pinnedSet.has(c.id))),
    [filteredConversations, pinnedSet],
  );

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

  function togglePin(id: string) {
    setPinnedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev]));
    setMenuOpenId(null);
  }

  function startRename(c: ConversationSummary) {
    setMenuOpenId(null);
    setRenamingId(c.id);
    setRenameValue(c.title);
  }

  async function submitRename(e: FormEvent, id: string) {
    e.preventDefault();
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    try {
      const updated = await api.renameConversation(id, trimmed);
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not rename this conversation.");
    } finally {
      setRenamingId(null);
    }
  }

  async function exportConversation(conversation: ConversationSummary, format: "md" | "pdf") {
    setMenuOpenId(null);
    try {
      const msgs =
        activeConversationId === conversation.id
          ? messages
          : (await api.getConversation(conversation.id)).messages;
      if (format === "md") exportChatAsMarkdown(conversation.title, branding.bot_name, msgs);
      else exportChatAsPdf(conversation.title, branding.bot_name, msgs);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not export this conversation.");
    }
  }

  async function deleteConversation(id: string) {
    setMenuOpenId(null);
    if (!window.confirm("Delete this conversation? This cannot be undone.")) return;
    try {
      await api.deleteConversation(id);
      const remaining = conversations.filter((item) => item.id !== id);
      setConversations(remaining);
      setPinnedIds((prev) => prev.filter((x) => x !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
        if (remaining[0]) void openConversation(remaining[0].id);
      }
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not delete this conversation.");
    }
  }

  function renderConversationRow(conversation: ConversationSummary) {
    const isPinned = pinnedSet.has(conversation.id);
    const isMenuOpen = menuOpenId === conversation.id;

    if (renamingId === conversation.id) {
      return (
        <form
          key={conversation.id}
          className="conversation-rename-form"
          onSubmit={(e) => void submitRename(e, conversation.id)}
        >
          <input
            className="conversation-rename-input"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => setRenamingId(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setRenamingId(null);
            }}
            autoFocus
            maxLength={160}
            aria-label="Rename conversation"
          />
        </form>
      );
    }

    return (
      <div
        className={`conversation-row${activeConversationId === conversation.id ? " is-active" : ""}${isMenuOpen ? " is-menu-open" : ""}`}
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
        {isPinned && !isMenuOpen && (
          <span className="pin-indicator" title="Pinned" aria-hidden="true">
            <svg viewBox="0 0 16 16">
              <path d="M9.8 2.2 13.8 6.2l-1.4 1.4-.9-.3-2.3 2.3.4 2.1-1.1 1.1-2.5-2.5-2.8 2.8-.7-.7 2.8-2.8-2.5-2.5 1.1-1.1 2.1.4 2.3-2.3-.3-.9 1.4-1.4Z" />
            </svg>
          </span>
        )}
        <div className="conversation-menu-wrap" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="conversation-dots"
            onClick={() => setMenuOpenId(isMenuOpen ? null : conversation.id)}
            aria-label={`More options for ${conversation.title}`}
            aria-expanded={isMenuOpen}
            title="More options"
            disabled={chatBusy || historyLoading}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="3.2" r="1.3" />
              <circle cx="8" cy="8" r="1.3" />
              <circle cx="8" cy="12.8" r="1.3" />
            </svg>
          </button>
          {isMenuOpen && (
            <div className="chat-popover-menu" role="menu">
              <button
                type="button"
                className="chat-popover-item"
                role="menuitem"
                onClick={() => togglePin(conversation.id)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M9.8 2.2 13.8 6.2l-1.4 1.4-.9-.3-2.3 2.3.4 2.1-1.1 1.1-2.5-2.5-2.8 2.8-.7-.7 2.8-2.8-2.5-2.5 1.1-1.1 2.1.4 2.3-2.3-.3-.9 1.4-1.4Z" />
                </svg>
                <span>{isPinned ? "Unpin" : "Pin"}</span>
              </button>
              <button
                type="button"
                className="chat-popover-item"
                role="menuitem"
                onClick={() => startRename(conversation)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m10.9 2.1 3 3M2.5 13.5l.8-3.2L11.8 1.8a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2l-8.5 8.5-3.2.8Z" />
                </svg>
                <span>Rename</span>
              </button>
              <button
                type="button"
                className="chat-popover-item"
                role="menuitem"
                onClick={() => void exportConversation(conversation, "md")}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M8 2.5v7.5M5 7.5 8 10.5l3-3M2.5 12.5h11" />
                </svg>
                <span>Export Markdown</span>
              </button>
              <button
                type="button"
                className="chat-popover-item"
                role="menuitem"
                onClick={() => void exportConversation(conversation, "pdf")}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3.5 2.5h6l3 3v8a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" />
                  <path d="M9.5 2.5v3h3" />
                </svg>
                <span>Export PDF</span>
              </button>
              <button
                type="button"
                className="chat-popover-item is-danger"
                role="menuitem"
                onClick={() => void deleteConversation(conversation.id)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3 4.5h10M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.7 8.5a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.7-8.5" />
                </svg>
                <span>Delete</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={layoutRef}
      className={`chat-layout${historyOpen ? " history-open" : ""}${sidebarCollapsed ? " sidebar-collapsed" : ""}${isResizing ? " is-resizing" : ""}`}
      style={{ ["--sidebar-width" as string]: `${sidebarWidth}px` }}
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
        <div className="sidebar-header">
          <span className="sidebar-brand">{branding.bot_name}</span>
          <div className="sidebar-header-actions">
            <button
              type="button"
              className={`sidebar-toggle-btn${searchOpen ? " is-active" : ""}`}
              onClick={() => {
                setSearchOpen((prev) => {
                  if (prev) setSearchQuery("");
                  return !prev;
                });
              }}
              aria-label="Search chats"
              title="Search chats (Ctrl+Shift+K)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="7.2" cy="7.2" r="4.7" />
                <path d="m10.8 10.8 3 3" />
              </svg>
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
        </div>

        {searchOpen && (
          <div className="sidebar-search">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7.2" cy="7.2" r="4.7" />
              <path d="m10.8 10.8 3 3" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats…"
              aria-label="Search chats"
            />
          </div>
        )}

        <button
          className="new-chat-button"
          onClick={startNewChat}
          disabled={chatBusy || historyLoading}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M11.5 2.5 13.5 4.5 6 12H4v-2l7.5-7.5Z" />
            <path d="M3 13.5h10" />
          </svg>
          <span>New chat</span>
        </button>

        <div className="conversation-list">
          {historyLoading && conversations.length === 0 ? (
            <p className="conversation-empty">Loading chats…</p>
          ) : filteredConversations.length === 0 ? (
            <p className="conversation-empty">
              {searchQuery ? "No matching chats." : "Your conversations will appear here."}
            </p>
          ) : (
            <>
              {pinnedList.length > 0 && (
                <div className="conversation-group">
                  <p className="conversation-heading">Pinned</p>
                  {pinnedList.map(renderConversationRow)}
                </div>
              )}
              {unpinnedGrouped.map((group) => (
                <div className="conversation-group" key={group.label}>
                  <p className="conversation-heading">{group.label}</p>
                  {group.items.map(renderConversationRow)}
                </div>
              ))}
            </>
          )}
        </div>
        {historyError && <p className="conversation-error" role="alert">{historyError}</p>}

        <div className="sidebar-footer" onClick={(e) => e.stopPropagation()}>
          <div className="sidebar-user">
            <span className="sidebar-user-avatar" aria-hidden="true">
              {username.slice(0, 1).toUpperCase()}
            </span>
            <span className="sidebar-user-name" title={username}>
              {username}
            </span>
          </div>
          <div className="sidebar-settings-wrap">
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={() => setSettingsOpen((open) => !open)}
              aria-label="Settings"
              aria-expanded={settingsOpen}
              title="Settings"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="2.2" />
                <path d="M8 1.8v1.5M8 12.7v1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M1.8 8h1.5M12.7 8h1.5M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" />
              </svg>
            </button>
            {settingsOpen && (
              <div className="chat-popover-menu settings-popover" role="menu">
                <button
                  type="button"
                  className="chat-popover-item"
                  role="menuitem"
                  onClick={toggleTheme}
                >
                  {theme === "dark" ? (
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="8" cy="8" r="3" />
                      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7Z" />
                    </svg>
                  )}
                  <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
                </button>
                {onOpenSettings && (
                  <button
                    type="button"
                    className="chat-popover-item"
                    role="menuitem"
                    onClick={() => {
                      setSettingsOpen(false);
                      onOpenSettings();
                    }}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="8" cy="8" r="2.2" />
                      <path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5" />
                    </svg>
                    <span>Assistant settings</span>
                  </button>
                )}
                {onSignOut && (
                  <button
                    type="button"
                    className="chat-popover-item is-danger"
                    role="menuitem"
                    onClick={() => {
                      setSettingsOpen(false);
                      onSignOut();
                    }}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M6 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H6M10.5 11.5 14 8l-3.5-3.5M14 8H6" />
                    </svg>
                    <span>Sign out</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>

      {!sidebarCollapsed && (
        <div
          className="sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="Drag to resize sidebar (double-click to reset)"
          onMouseDown={(e) => {
            e.preventDefault();
            setIsResizing(true);
          }}
          onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setSidebarWidth((w) => Math.max(MIN_SIDEBAR_WIDTH, w - 16));
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setSidebarWidth((w) => Math.min(MAX_SIDEBAR_WIDTH, w + 16));
            }
          }}
        />
      )}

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
          onConversationActivity={() => {
            void refreshConversations();
            // Pick up background auto-generated title shortly after the first turn.
            if (messages.length <= 2) {
              window.setTimeout(() => void refreshConversations(), 2500);
            }
          }}
          onBusyChange={setChatBusy}
          onNewChat={startNewChat}
        />
      </main>
    </div>
  );
}
