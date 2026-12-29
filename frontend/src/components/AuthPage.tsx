import { useEffect, useState, type FormEvent } from "react";
import { api, tokenStore } from "../api";
import type { User } from "../types";

interface Props {
  onAuthed: (user: User, isNew: boolean) => Promise<void>;
  verifyToken?: string;
  resetToken?: string;
}

export default function AuthPage({ onAuthed, verifyToken, resetToken }: Props) {
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset-token">(
    resetToken ? "reset-token" : "login",
  );
  const [businessName, setBusinessName] = useState("");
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
        window.location.hash = "#/";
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
  }, [verifyToken]);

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
      const res = await api.resendManagerVerification(target);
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
        const res = await api.register(emailOrUser, password, businessName);
        setPendingEmail(res.email);
        setNotice(res.message);
        setPassword("");
        return;
      }
      if (mode === "forgot") {
        const res = await api.forgotManagerPassword(emailOrUser);
        setNotice(res.message);
        return;
      }
      if (mode === "reset-token" && resetToken) {
        const res = await api.resetPasswordWithToken(resetToken, password);
        setNotice(res.message);
        setPassword("");
        setConfirmPassword("");
        setMode("login");
        window.location.hash = "#/";
        return;
      }
      const res = await api.login(emailOrUser, password);
      tokenStore.set(res.access_token);
      await onAuthed(res.user, false);
    } catch (err) {
      tokenStore.clear();
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-intro">
        <div className="auth-intro-inner">
          <div className="auth-badge">
            <span className="auth-badge-dot" aria-hidden="true" />
            <span>AI Document Assistant</span>
          </div>
          <h1>An assistant that answers from your own documents</h1>
          <p>
            Set up your company or department, upload your files, shape how the assistant talks, then
            share one chat link. Your staff or customers sign up with their Gmail address and can only
            chat. Only you manage the documents.
          </p>
          <div className="auth-highlights">
            <div className="auth-highlight">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M5 3.5h7l3.5 3.5v9.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z" />
                <path d="M12 3.5v3.5h3.5M7.5 10.5h5M7.5 13.5h3.5" />
              </svg>
              <div>
                <strong>Cited answers</strong>
                <span>Every reply links back to your exact document and page.</span>
              </div>
            </div>
            <div className="auth-highlight">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 2.8 4.2 5.2v4.6c0 3.7 2.5 6.8 5.8 7.7 3.3-.9 5.8-4 5.8-7.7V5.2L10 2.8Z" />
                <path d="m7.6 10.1 1.7 1.7 3.3-3.4" />
              </svg>
              <div>
                <strong>Manager-controlled</strong>
                <span>Only you manage files and settings; members simply chat.</span>
              </div>
            </div>
            <div className="auth-highlight">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M8.4 11.6a3.2 3.2 0 0 0 4.5 0l2.4-2.4a3.2 3.2 0 0 0-4.5-4.5L9.4 6.1" />
                <path d="M11.6 8.4a3.2 3.2 0 0 0-4.5 0l-2.4 2.4a3.2 3.2 0 1 0 4.5 4.5l1.4-1.4" />
              </svg>
              <div>
                <strong>One-click sharing</strong>
                <span>Invite staff or customers with a single verified Gmail link.</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="auth-form-pane">
      {verifying ? (
        <div className="auth-card auth-card-elevated" role="status">
          <div className="auth-card-head">
            <h2>Verifying your Gmail…</h2>
            <p className="auth-subtitle">Please wait a moment while we confirm your email address.</p>
          </div>
        </div>
      ) : pendingEmail ? (
        <div className="auth-card auth-card-elevated" role="status">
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
            Open your Gmail inbox, find our email, and click the <strong>Verify</strong> button to
            activate your account.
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
      ) : (
        <form className="auth-card auth-card-elevated" onSubmit={(e) => void submit(e)}>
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
              {mode === "register"
                ? "Create manager account"
                : mode === "login"
                  ? "Welcome back"
                  : mode === "forgot"
                    ? "Reset your password"
                    : "Set a new password"}
            </h2>
            <p className="auth-subtitle">
              {mode === "register"
                ? "Set up your workspace and start uploading documents."
                : mode === "login"
                  ? "Sign in to manage your documents and assistant."
                  : mode === "forgot"
                    ? "Enter your Gmail address and we'll send a reset link."
                    : "Choose a strong new password for your account."}
            </p>
          </div>

          {mode === "register" && (
            <label className="field">
              <span>Company or department</span>
              <input
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g. Ethiopian Airlines HR"
                maxLength={120}
                required
                autoFocus
              />
            </label>
          )}

          {mode !== "reset-token" && (
            <label className="field">
              <span>{mode === "login" ? "Gmail address or username" : "Gmail address"}</span>
              <input
                type={mode === "login" ? "text" : "email"}
                value={emailOrUser}
                onChange={(e) => setEmailOrUser(e.target.value)}
                placeholder="you@gmail.com"
                required
                autoComplete="email"
                autoFocus={mode !== "register"}
              />
              {mode === "register" && (
                <small className="hint">We will send a verification link to this Gmail.</small>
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
                  minLength={mode === "login" ? 1 : 8}
                  required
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
                minLength={8}
                required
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
              ? mode === "register"
                ? "Creating account…"
                : mode === "login"
                  ? "Signing in…"
                  : mode === "forgot"
                    ? "Sending reset link…"
                    : "Updating password…"
              : mode === "register"
                ? "Sign up with Gmail"
                : mode === "login"
                  ? "Sign in"
                  : mode === "forgot"
                    ? "Send reset link"
                    : "Update password"}
          </button>

          {(mode === "forgot" || mode === "reset-token") && (
            <button type="button" className="link auth-center-link" onClick={() => switchMode("login")}>
              ← Back to sign in
            </button>
          )}

          <p className="auth-footer-note">
            Staff or customers? Use the chat link your document manager shared with you.
          </p>
        </form>
      )}
      </div>
    </div>
  );
}
