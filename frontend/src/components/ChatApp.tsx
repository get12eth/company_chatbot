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
  const [showPassword, setShowPassword] = useState(false);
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

  const botInitial = info.bot_name.slice(0, 1).toUpperCase();

  const brandHeader = (
    <div className="login-brand">
      <div className="login-brand-mark" aria-hidden="true">{botInitial}</div>
      <div className="login-brand-meta">
        <h1>{info.bot_name}</h1>
        <span className="login-brand-org">{info.name}</span>
      </div>
    </div>
  );

  if (verifying) {
    return (
      <div className="login-page">
        <div className="auth-card auth-card-glass" role="status">
          {brandHeader}
          <div className="auth-card-head">
            <h2>Verifying your Gmail…</h2>
            <p className="auth-subtitle">Please wait a moment while we confirm your email address.</p>
          </div>
        </div>
      </div>
    );
  }

  if (pendingEmail) {
    return (
      <div className="login-page">
        <div className="auth-card auth-card-glass" role="status">
          {brandHeader}
          <div className="auth-status-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <rect x="3" y="5" width="18" height="14" rx="2.5" />
              <path d="m4 7 8 6 8-6" />
            </svg>
          </div>
          <div className="auth-card-head">
            <h2>Check your Gmail inbox</h2>
            <p className="auth-subtitle">{notice || `We sent a verification email to ${pendingEmail}.`}</p>
          </div>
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
              {busy ? "Sending…" : "Resend email"}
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
      <form className="auth-card auth-card-glass" onSubmit={(e) => void submit(e)}>
        {brandHeader}

        {(mode === "login" || mode === "register") && (
          <div className="auth-tabs" role="tablist" aria-label="Account mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={`auth-tab${mode === "login" ? " is-active" : ""}`}
              onClick={() => switchMode("login")}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={`auth-tab${mode === "register" ? " is-active" : ""}`}
              onClick={() => switchMode("register")}
            >
              Create account
            </button>
          </div>
        )}

        <div className="auth-card-head">
          <h2>
            {mode === "login"
              ? "Sign in to chat"
              : mode === "register"
                ? "Create your account"
                : mode === "forgot"
                  ? "Reset your password"
                  : "Set a new password"}
          </h2>
          <p className="auth-subtitle">
            {mode === "login"
              ? `Ask questions and get cited answers from ${info.name}'s documents.`
              : mode === "register"
                ? "Sign up with your Gmail address to start chatting."
                : mode === "forgot"
                  ? "Enter your Gmail address and we'll send a reset link."
                  : "Choose a strong new password for your account."}
          </p>
        </div>

        {mode !== "reset-token" && (
          <label className="field">
            <span>{mode === "login" ? "Gmail address or username" : "Gmail address"}</span>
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
            <div className="field-label-row">
              <span>{mode === "reset-token" ? "New password" : "Password"}</span>
              {mode === "login" && (
                <button type="button" className="link link-subtle" onClick={() => switchMode("forgot")}>
                  Forgot password?
                </button>
              )}
            </div>
            <div className="password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "login" ? "Enter your password" : "At least 8 characters"}
                required
                minLength={mode === "login" ? 1 : 8}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? (
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M3 3l14 14M8.5 8.6a2.3 2.3 0 0 0 2.9 2.9M5.2 6.5C3.5 7.7 2.4 9.5 2.4 10c0 .7 3.1 5 7.6 5 1.4 0 2.7-.4 3.8-1M8.2 5.2c.6-.1 1.2-.2 1.8-.2 4.5 0 7.6 4.3 7.6 5 0 .4-.8 1.8-2.2 3" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M2.4 10c0-.7 3.1-5 7.6-5s7.6 4.3 7.6 5-3.1 5-7.6 5-7.6-4.3-7.6-5Z" />
                    <circle cx="10" cy="10" r="2.3" />
                  </svg>
                )}
              </button>
            </div>
            {mode !== "login" && <small className="hint">Minimum 8 characters.</small>}
          </label>
        )}

        {mode === "reset-token" && (
          <label className="field">
            <span>Confirm new password</span>
            <input
              type={showPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new password"
              required
              minLength={8}
              autoComplete="new-password"
            />
          </label>
        )}

        {notice && <p className="auth-notice" role="status">{notice}</p>}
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

        <button className="btn auth-submit" type="submit" disabled={busy}>
          {busy
            ? mode === "login"
              ? "Signing in…"
              : mode === "register"
                ? "Creating account…"
                : mode === "forgot"
                  ? "Sending reset link…"
                  : "Updating password…"
            : mode === "login"
              ? "Sign in"
              : mode === "register"
                ? "Sign up with Gmail"
                : mode === "forgot"
                  ? "Send reset link"
                  : "Update password"}
        </button>

        {(mode === "forgot" || mode === "reset-token") && (
          <button type="button" className="link auth-center-link" onClick={() => switchMode("login")}>
            ← Back to sign in
          </button>
        )}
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
