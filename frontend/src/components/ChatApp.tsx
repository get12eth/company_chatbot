import { useEffect, useState, type FormEvent } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "../api";
import { brandStyle, copyText } from "../brand";
import type { PublicBusiness, User } from "../types";
import ConversationChat from "./ConversationChat";

function ChatLogin({ info, onAuthed }: { info: PublicBusiness; onAuthed: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register" | "reset">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [pendingUser, setPendingUser] = useState<User | null>(null);
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(next: "login" | "register" | "reset") {
    setMode(next);
    setError(null);
    setNotice(null);
    setPassword("");
    setConfirmPassword("");
    setRecoveryCode("");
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
        const res = await api.publicResetPassword(info.slug, username, recoveryCode, password);
        setIssuedCode(res.recovery_code);
        setPendingUser(null);
        setPassword("");
        setConfirmPassword("");
        setRecoveryCode("");
        setBusy(false);
        return;
      }
      const res =
        mode === "login"
          ? await api.publicLogin(info.slug, username, password)
          : await api.publicRegister(info.slug, username, password);
      tokenStore.set(res.access_token);
      if (mode === "register" && res.recovery_code) {
        setPendingUser(res.user);
        setIssuedCode(res.recovery_code);
        setBusy(false);
        return;
      }
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  }

  if (issuedCode) {
    return (
      <div className="login-page">
        <div className="auth-card" role="status">
          <h1>{info.bot_name}</h1>
          <p className="hint">{info.name}</p>
          <h2>Save your recovery code</h2>
          <p className="hint">
            {pendingUser
              ? "Save this one-time code somewhere safe. You will need it if you ever forget your password. It will not be shown again."
              : "Your password was updated and a new recovery code was issued. Save it before signing in."}
          </p>
          <div className="cred-card">
            <pre>{issuedCode}</pre>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-ghost grow"
              onClick={() => {
                void copyText(issuedCode).then((ok) => {
                  if (ok) {
                    setCopiedCode(true);
                    window.setTimeout(() => setCopiedCode(false), 1800);
                  }
                });
              }}
            >
              {copiedCode ? "Copied" : "Copy code"}
            </button>
            <button
              type="button"
              className="btn grow"
              onClick={() => {
                if (pendingUser) {
                  onAuthed(pendingUser);
                } else {
                  setIssuedCode(null);
                  setMode("login");
                  setNotice("Password updated. Sign in with your new password.");
                }
              }}
            >
              {pendingUser ? "I saved it — continue" : "Back to sign in"}
            </button>
          </div>
        </div>
      </div>
    );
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
        {mode === "reset" && (
          <label className="field">
            <span>Recovery code</span>
            <input
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
              required
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
            />
          </label>
        )}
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
            {user.role === "manager" && (
              <div className="who">
                <a className="btn btn-ghost" href="#/">
                  Dashboard
                </a>
              </div>
            )}
          </header>
          <ConversationChat branding={info} audience="member" username={user.username} onSignOut={signOut} />
        </>
      ) : (
        <ChatLogin info={info} onAuthed={setUser} />
      )}
    </div>
  );
}
