import { useEffect, useState, type FormEvent } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "../api";
import { brandStyle } from "../brand";
import type { PublicBusiness, User } from "../types";
import ConversationChat from "./ConversationChat";

function ChatLogin({ info, onAuthed }: { info: PublicBusiness; onAuthed: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register" | "reset">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(next: "login" | "register" | "reset") {
    setMode(next);
    setError(null);
    setNotice(null);
    setPassword("");
    setConfirmPassword("");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (mode === "reset" && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "reset") {
        await api.publicResetPassword(info.slug, username, password);
        setMode("login");
        setPassword("");
        setConfirmPassword("");
        setNotice("Password updated. Sign in with your new password.");
        setBusy(false);
        return;
      }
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
        <h2>
          {mode === "login"
            ? "Sign in to chat"
            : mode === "register"
              ? "Create your chat account"
              : "Reset forgotten password"}
        </h2>
        <label className="field">
          <span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus autoComplete="username" />
        </label>
        <label className="field">
          <span>{mode === "reset" ? "New password" : "Password"}</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={mode === "login" ? 1 : 8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
          />
          {mode !== "login" && <small className="hint">At least 8 characters.</small>}
        </label>
        {mode === "reset" && (
          <label className="field">
            <span>Confirm new password</span>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </label>
        )}
        {notice && <p className="hint" role="status">{notice}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn" type="submit" disabled={busy}>
          {mode === "login" ? "Sign in" : mode === "register" ? "Create account" : "Reset password"}
        </button>
        {mode === "login" && (
          <button type="button" className="link" onClick={() => switchMode("reset")}>
            Forgot password?
          </button>
        )}
        <button
          type="button"
          className="link"
          onClick={() => switchMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login" ? "No account yet? Create one" : "Back to sign in"}
        </button>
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
