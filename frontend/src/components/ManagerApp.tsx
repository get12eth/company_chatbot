import { useEffect, useState, type ReactNode } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "../api";
import { brandStyle, copyText, shareUrl } from "../brand";
import { applyTheme, getCurrentTheme, type Theme } from "../theme";
import type { Business, User } from "../types";
import AssistantSettings from "./AssistantSettings";
import AuthPage from "./AuthPage";
import ConversationChat from "./ConversationChat";
import DocumentsPanel from "./DocumentsPanel";
import EvalPanel from "./EvalPanel";
import FeedbackPanel from "./FeedbackPanel";
import MembersPanel from "./MembersPanel";

type Tab = "documents" | "assistant" | "members" | "feedback" | "evals" | "chat";

interface NavItem {
  id: Tab;
  label: string;
  section: "Knowledge" | "People & Quality" | "Preview";
  title: string;
  subtitle: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "documents",
    label: "Documents",
    section: "Knowledge",
    title: "Knowledge Base",
    subtitle: "Upload files or web pages that ground your assistant's answers with citations.",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M5 3.5h7l3.5 3.5v9.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z" />
        <path d="M12 3.5v3.5h3.5M7.5 10.5h5M7.5 13.5h3.5" />
      </svg>
    ),
  },
  {
    id: "assistant",
    label: "Assistant",
    section: "Knowledge",
    title: "Assistant Settings",
    subtitle: "Configure your assistant's name, tone, language, instructions, and branding.",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="3" />
        <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4" />
      </svg>
    ),
  },
  {
    id: "members",
    label: "Members",
    section: "People & Quality",
    title: "Members",
    subtitle: "Manage staff and customers who have signed up to chat via your shared link.",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="8" cy="7" r="2.75" />
        <path d="M3 16c0-2.5 2.2-4.2 5-4.2s5 1.7 5 4.2" />
        <circle cx="14.2" cy="7.8" r="2" />
        <path d="M14.5 12c1.8.3 3 1.5 3 3.5" />
      </svg>
    ),
  },
  {
    id: "feedback",
    label: "Feedback",
    section: "People & Quality",
    title: "Feedback & Insights",
    subtitle: "Review thumbs-up ratings, thumbs-down reports, and unanswered questions.",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3.5 4.5h13a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8l-3.5 3v-3h-1a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z" />
        <path d="M7 9.5h6M7 12h3.5" />
      </svg>
    ),
  },
  {
    id: "evals",
    label: "Evaluation",
    section: "People & Quality",
    title: "Evaluation Suite",
    subtitle: "Run repeatable Q&A benchmarks to verify answer accuracy and citations.",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M4 15.5V9.5M10 15.5V4.5M16 15.5v-6" />
        <path d="M2.5 16.5h15" />
      </svg>
    ),
  },
  {
    id: "chat",
    label: "Test chat",
    section: "Preview",
    title: "Test Chat",
    subtitle: "Preview how your assistant responds using your live documents.",
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 3.2c-4 0-7.2 2.8-7.2 6.3 0 1.8.9 3.5 2.3 4.6L4.2 17l3.2-1.1c.8.3 1.7.4 2.6.4 4 0 7.2-2.8 7.2-6.3S14 3.2 10 3.2Z" />
      </svg>
    ),
  },
];

const NAV_SECTIONS: NavItem["section"][] = ["Knowledge", "People & Quality", "Preview"];

/** The document manager's dashboard. Chat-only accounts can never reach it. */
export default function ManagerApp({
  verifyToken,
  resetToken,
}: {
  verifyToken?: string;
  resetToken?: string;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [booting, setBooting] = useState(() => tokenStore.get() !== null);
  const [tab, setTab] = useState<Tab>("documents");
  const [copied, setCopied] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => getCurrentTheme());
  const [stats, setStats] = useState<{ docs: number; chunks: number; members: number } | null>(null);

  function signOut() {
    tokenStore.clear();
    setUser(null);
    setBusiness(null);
    setStats(null);
  }

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    if (!tokenStore.get()) return;
    Promise.all([api.me(), api.getBusiness()])
      .then(([u, b]) => {
        setUser(u);
        setBusiness(b);
      })
      .catch(() => tokenStore.clear())
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (!user || !business) return;
    let cancelled = false;
    Promise.all([
      api.listDocuments().catch(() => []),
      api.listMembers().catch(() => []),
    ]).then(([docs, members]) => {
      if (cancelled) return;
      const chunks = docs.reduce((sum, d) => sum + (d.chunks || 0), 0);
      setStats({ docs: docs.length, chunks, members: members.length });
    });
    return () => {
      cancelled = true;
    };
  }, [user, business, tab]);

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  }

  if (booting) return <div className="boot">Loading…</div>;

  if (!user || !business) {
    return (
      <AuthPage
        verifyToken={verifyToken}
        resetToken={resetToken}
        onAuthed={async (u) => {
          const b = await api.getBusiness();
          setUser(u);
          setBusiness(b);
          setTab("documents");
        }}
      />
    );
  }

  const chatLink = shareUrl(business.slug);
  const activeNav = NAV_ITEMS.find((n) => n.id === tab) ?? NAV_ITEMS[0];
  const botInitial = (business.bot_name || business.name || "A").slice(0, 1).toUpperCase();

  async function copyLink() {
    if (await copyText(chatLink)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="app dashboard-shell" style={brandStyle(business.accent_color)}>
      <aside className="dash-sidebar" aria-label="Workspace navigation">
        <div className="dash-brand">
          <div className="dash-brand-mark" aria-hidden="true">{botInitial}</div>
          <div className="dash-brand-copy">
            <span className="dash-brand-name">Knowledge Desk</span>
            <span className="dash-brand-sub">Manager console</span>
          </div>
        </div>

        <div className="dash-workspace-card">
          <div className="dash-workspace-row">
            <span className="dash-status-dot" aria-hidden="true" />
            <strong className="dash-workspace-name" title={business.name}>{business.name}</strong>
          </div>
          <div className="dash-workspace-meta">
            <span>{business.bot_name}</span>
            <span>·</span>
            <span>{business.tone}</span>
          </div>
        </div>

        <nav className="dash-nav">
          {NAV_SECTIONS.map((section) => (
            <div className="dash-nav-group" key={section}>
              <div className="dash-nav-label">{section}</div>
              {NAV_ITEMS.filter((item) => item.section === section).map((item) => {
                const badge =
                  item.id === "documents" && stats
                    ? stats.docs
                    : item.id === "members" && stats
                      ? stats.members
                      : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.id}
                    className={`dash-nav-item${tab === item.id ? " is-active" : ""}`}
                    onClick={() => setTab(item.id)}
                  >
                    <span className="dash-nav-icon">{item.icon}</span>
                    <span className="dash-nav-text">{item.label}</span>
                    {badge !== null && <span className="dash-nav-badge">{badge}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="dash-sidebar-foot">
          <div className="dash-user">
            <div className="dash-user-avatar" aria-hidden="true">
              {user.username.slice(0, 1).toUpperCase()}
            </div>
            <div className="dash-user-meta">
              <strong title={user.username}>{user.username}</strong>
              <span>Document manager</span>
            </div>
          </div>
          <div className="dash-foot-actions">
            <button
              type="button"
              className="btn btn-ghost dash-foot-btn"
              onClick={toggleTheme}
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <button
              type="button"
              className="btn btn-ghost dash-foot-btn"
              onClick={signOut}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="dash-stage">
        <header className="dash-topbar">
          <div className="dash-breadcrumb">
            <span className="dash-crumb-root">{business.name}</span>
            <span className="dash-crumb-sep" aria-hidden="true">/</span>
            <span className="dash-crumb-current">{activeNav.label}</span>
          </div>
          <div className="dash-topbar-actions">
            <button type="button" className="btn btn-ghost" onClick={() => void copyLink()}>
              {copied ? "Link copied ✓" : "Copy chat link"}
            </button>
            <a
              className="btn"
              href={chatLink}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open chat ↗
            </a>
          </div>
        </header>

        <div className="dash-mobile-tabs" role="tablist" aria-label="Workspace sections">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`tab${tab === item.id ? " is-active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className={`dash-main${tab === "chat" ? " is-chat" : ""}`}>
          {tab !== "chat" && (
            <div className="dash-header">
              <div>
                <p className="eyebrow">{activeNav.section}</p>
                <h1>{activeNav.title}</h1>
                <p className="dash-header-sub">{activeNav.subtitle}</p>
              </div>
              <span className="workspace-badge">
                <span className="dash-status-dot" aria-hidden="true" />
                Live workspace
              </span>
            </div>
          )}

          {tab === "documents" && stats && (
            <div className="dash-kpis" aria-label="Workspace overview">
              <div className="dash-kpi">
                <span className="dash-kpi-label">Documents indexed</span>
                <strong className="dash-kpi-value">{stats.docs}</strong>
                <span className="dash-kpi-sub">
                  {stats.chunks.toLocaleString()} searchable {stats.chunks === 1 ? "chunk" : "chunks"}
                </span>
              </div>
              <div className="dash-kpi">
                <span className="dash-kpi-label">Team members</span>
                <strong className="dash-kpi-value">{stats.members}</strong>
                <span className="dash-kpi-sub">Verified chat accounts</span>
              </div>
              <div className="dash-kpi">
                <span className="dash-kpi-label">Active assistant</span>
                <strong className="dash-kpi-value dash-kpi-text">{business.bot_name}</strong>
                <span className="dash-kpi-sub">
                  {business.tone} · {business.show_sources ? "Citations enabled" : "Citations hidden"}
                </span>
              </div>
            </div>
          )}

          <div className={`dash-content${tab === "chat" ? " is-chat" : ""}`}>
            {tab === "documents" && <DocumentsPanel />}
            {tab === "assistant" && (
              <AssistantSettings business={business} onSaved={setBusiness} onDeleted={signOut} />
            )}
            {tab === "members" && <MembersPanel />}
            {tab === "feedback" && <FeedbackPanel />}
            {tab === "evals" && <EvalPanel />}
            {tab === "chat" && (
              <ConversationChat
                branding={business}
                audience="manager"
                username={user.username}
                onSignOut={signOut}
                onOpenSettings={() => setTab("assistant")}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
