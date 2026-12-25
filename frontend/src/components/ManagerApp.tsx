import { useEffect, useState } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "../api";
import { brandStyle, copyText, shareUrl } from "../brand";
import type { Business, User } from "../types";
import AssistantSettings from "./AssistantSettings";
import AuthPage from "./AuthPage";
import ConversationChat from "./ConversationChat";
import DocumentsPanel from "./DocumentsPanel";
import EvalPanel from "./EvalPanel";
import FeedbackPanel from "./FeedbackPanel";
import MembersPanel from "./MembersPanel";

type Tab = "documents" | "assistant" | "members" | "feedback" | "evals" | "chat";
const TABS: { id: Tab; label: string }[] = [
  { id: "documents", label: "Documents" },
  { id: "assistant", label: "Assistant" },
  { id: "members", label: "Members" },
  { id: "feedback", label: "Feedback" },
  { id: "evals", label: "Evaluation" },
  { id: "chat", label: "Test chat" },
];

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

  function signOut() {
    tokenStore.clear();
    setUser(null);
    setBusiness(null);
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
          setTab("documents"); // everyone starts by adding documents
        }}
      />
    );
  }

  async function copyLink() {
    if (business && (await copyText(shareUrl(business.slug)))) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="app" style={brandStyle(business.accent_color)}>
      <header className="topbar">
        <div className="brand">Knowledge desk</div>
        <div className="who">
          <span className="who-name">{business.name}</span>
          <button className="btn btn-ghost" onClick={() => void copyLink()}>
            {copied ? "Link copied" : "Copy chat link"}
          </button>
          <button className="btn btn-ghost" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>

      <main className="main">
        <div className="page-heading">
          <div>
            <p className="eyebrow">Workspace</p>
            <h1>{business.name}</h1>
            <p>Manage your knowledge base and the assistant your team relies on.</p>
          </div>
          <span className="workspace-badge">Assistant workspace</span>
        </div>
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={`tab${tab === t.id ? " is-active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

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
      </main>
    </div>
  );
}
