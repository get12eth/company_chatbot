import { useEffect, useState, type FormEvent } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "../api";
import { brandStyle } from "../brand";
import type { PublicBusiness, User } from "../types";
import ConversationChat from "./ConversationChat";

function ChatLogin({ info, onAuthed }: { info: PublicBusiness; onAuthed: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === "login"
          ? await api.publicLogin(info.slug, username, password)
          : await api.publicRegister(info.slug, username, password);
      tokenStore.set(res.access_token);
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="auth-card" onSubmit={submit}>
        <h1>{info.bot_name}</h1>
        <p className="hint">{info.name}</p>
        <h2>{mode === "login" ? "Sign in to chat" : "Create your chat account"}</h2>
        <label className="field">
          <span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus autoComplete="username" />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={mode === "register" ? 8 : 1}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
          />
          {mode === "register" && <small className="hint">At least 8 characters.</small>}
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn" type="submit" disabled={busy}>
          {mode === "login" ? "Sign in" : "Create account"}
        </button>
        {info.allow_signup && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError(null);
            }}
          >
            {mode === "login" ? "No account yet? Create one" : "Have an account? Sign in"}
          </button>
        )}
      </form>
    </div>
  );
}

/** The shared chat-only page: #/chat/<slug>. No documents, no settings, no member list. */
export default function ChatApp({ slug }: { slug: string }) {
  const [info, setInfo] = useState<PublicBusiness | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(() => tokenStore.get() !== null);

  function signOut() {
    tokenStore.clear();
    setUser(null);
  }

  useEffect(() => {
    api
      .publicInfo(slug)
      .then(setInfo)
      .catch((e) => setMissing(e instanceof Error ? e.message : "Could not load this assistant."));
  }, [slug]);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    if (!tokenStore.get()) return;
    api
      .session()
      .then((s) => {
        if (s.business.slug !== slug) tokenStore.clear();
        else setUser(s.user);
      })
      .catch(() => tokenStore.clear())
      .finally(() => setBooting(false));
  }, [slug]);

  useEffect(() => {
    if (info) document.title = info.bot_name;
  }, [info]);

  if (missing) {
    return (
      <div className="boot">
        <div>
          <h1>Assistant not found</h1>
          <p className="hint">{missing}</p>
        </div>
      </div>
    );
  }
  if (!info || booting) return <div className="boot">Loading…</div>;

  return (
    <div className="app chat-page" style={brandStyle(info.accent_color)}>
      {user ? (
        <>
          <header className="topbar">
            <div className="brand">{info.bot_name}</div>
            <div className="who">
              <span className="who-name">{user.username}</span>
              {user.role === "manager" && (
                <a className="btn btn-ghost" href="#/">
                  Dashboard
                </a>
              )}
              <button className="btn btn-ghost" onClick={signOut}>
                Sign out
              </button>
            </div>
          </header>
          <ConversationChat branding={info} audience="member" />
        </>
      ) : (
        <ChatLogin info={info} onAuthed={setUser} />
      )}
    </div>
  );
}
