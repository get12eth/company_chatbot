import { useEffect, useState, type FormEvent } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "../api";
import { brandStyle } from "../brand";
import type { PublicBusiness, User } from "../types";
import ConversationChat from "./ConversationChat";

function ChatLogin({
  info,
  onAuthed,
  verifyToken,
  resetToken,
}: {
  info: PublicBusiness;
  onAuthed: (u: User) => void;
  verifyToken?: string;
  resetToken?: string;
}) {
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset-token">(
    resetToken ? "reset-token" : "login",
  );
  const [emailOrUser, setEmailOrUser] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (resetToken) {
      setMode("reset-token");
      setError(null);
      setNotice(null);
    }
  }, [resetToken]);

  useEffect(() => {
    if (!verifyToken) return;
    let cancelled = false;
    setVerifying(true);
    setError(null);
    setNotice(null);
    api
      .verifyEmail(verifyToken)
      .then((res) => {
        if (cancelled) return;
        setNotice(res.message);
        setMode("login");
        setPendingEmail(null);
        window.location.hash = `#/chat/${info.slug}`;
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not verify your Gmail address.");
      })
      .finally(() => {
        if (!cancelled) setVerifying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [verifyToken, info.slug]);

  function switchMode(next: "login" | "register" | "forgot") {
    setMode(next);
    setPendingEmail(null);
    setError(null);
    setNotice(null);
    setPassword("");
    setConfirmPassword("");
  }

  async function resendVerification() {
    const target = pendingEmail || emailOrUser.trim();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.publicResendVerification(info.slug, target);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend verification email.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (mode === "reset-token" && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "register") {
        const res = await api.publicRegister(info.slug, emailOrUser, password);
        setPendingEmail(res.email);
        setNotice(res.message);
        setPassword("");
        return;
      }
      if (mode === "forgot") {
        const res = await api.publicForgotPassword(info.slug, emailOrUser);
        setNotice(res.message);
        return;
      }
      if (mode === "reset-token" && resetToken) {
        const res = await api.resetPasswordWithToken(resetToken, password);
        setNotice(res.message);
        setPassword("");
        setConfirmPassword("");
        setMode("login");
        window.location.hash = `#/chat/${info.slug}`;
        return;
      }
      const res = await api.publicLogin(info.slug, emailOrUser, password);
      tokenStore.set(res.access_token);
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  if (verifying) {
    return (
      <div className="login-page">
        <div className="auth-card" role="status">
          <h1>{info.bot_name}</h1>
          <p className="hint">{info.name}</p>
          <h2>Verifying your Gmail…</h2>
          <p className="hint">Please wait a moment while we confirm your email address.</p>
        </div>
      </div>
    );
  }

  if (pendingEmail) {
    return (
      <div className="login-page">
        <div className="auth-card" role="status">
          <h1>{info.bot_name}</h1>
          <p className="hint">{info.name}</p>
          <h2>Verify your Gmail</h2>
          <p className="hint">{notice || `We sent a verification email to ${pendingEmail}.`}</p>
          <p className="hint">
            Open your Gmail inbox and click the <strong>Verify</strong> button to activate your account.
          </p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row">
            <button
              type="button"
              className="btn btn-ghost grow"
              disabled={busy}
              onClick={() => void resendVerification()}
            >
              Resend email
            </button>
            <button
              type="button"
              className="btn grow"
              onClick={() => switchMode("login")}
            >
              Back to sign in
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="login-page">
      <form className="auth-card" onSubmit={(e) => void submit(e)}>
        <h1>{info.bot_name}</h1>
        <p className="hint">{info.name}</p>
        <h2>
          {mode === "login"
            ? "Sign in to chat"
            : mode === "register"
              ? "Sign up with Gmail"
              : mode === "forgot"
                ? "Reset password via Gmail"
                : "Set a new password"}
        </h2>

        {mode !== "reset-token" && (
          <label className="field">
            <span>{mode === "login" ? "Gmail address (or username)" : "Gmail address"}</span>
            <input
              type={mode === "login" ? "text" : "email"}
              value={emailOrUser}
              onChange={(e) => setEmailOrUser(e.target.value)}
              placeholder="you@gmail.com"
              required
              autoFocus
              autoComplete="email"
            />
            {mode === "register" && (
              <small className="hint">A verification email with a Verify button will be sent to your Gmail.</small>
            )}
          </label>
        )}

        {(mode === "login" || mode === "register" || mode === "reset-token") && (
          <label className="field">
            <span>{mode === "reset-token" ? "New password" : "Password"}</span>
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
        )}

        {mode === "reset-token" && (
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
        {mode === "login" && error?.toLowerCase().includes("verify your gmail") && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void resendVerification()}
          >
            Resend verification email
          </button>
        )}

        <button className="btn" type="submit" disabled={busy}>
          {mode === "login"
            ? "Sign in"
            : mode === "register"
              ? "Sign up with Gmail"
              : mode === "forgot"
                ? "Send reset link"
                : "Update password"}
        </button>

        {mode === "login" && (
          <button type="button" className="link" onClick={() => switchMode("forgot")}>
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
export default function ChatApp({
  slug,
  verifyToken,
  resetToken,
}: {
  slug: string;
  verifyToken?: string;
  resetToken?: string;
}) {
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
        <ChatLogin
          info={info}
          onAuthed={setUser}
          verifyToken={verifyToken}
          resetToken={resetToken}
        />
      )}
    </div>
  );
}
