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
        <h1>An assistant that answers from your own documents</h1>
        <p>
          Set up your company or department, upload your files, shape how the assistant talks, then
          share one chat link. Your staff or customers sign up with their Gmail address and can only
          chat. Only you manage the documents.
        </p>
      </div>

      {verifying ? (
        <div className="auth-card" role="status">
          <h2>Verifying your Gmail…</h2>
          <p className="hint">Please wait a moment while we confirm your email address.</p>
        </div>
      ) : pendingEmail ? (
        <div className="auth-card" role="status">
          <h2>Verify your Gmail</h2>
          <p className="hint">{notice || `We sent a verification email to ${pendingEmail}.`}</p>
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
      ) : (
        <form className="auth-card" onSubmit={(e) => void submit(e)}>
          <h2>
            {mode === "register"
              ? "Create the document manager account"
              : mode === "login"
                ? "Document manager sign in"
                : mode === "forgot"
                  ? "Reset password via Gmail"
                  : "Set a new password"}
          </h2>

          {mode === "register" && (
            <label className="field">
              <span>Company or department</span>
              <input
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                maxLength={120}
                required
                autoFocus
              />
            </label>
          )}

          {mode !== "reset-token" && (
            <label className="field">
              <span>{mode === "login" ? "Gmail address (or username)" : "Gmail address"}</span>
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
                <small className="hint">We will send a verification link with a Verify button to this Gmail.</small>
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
                minLength={mode === "login" ? 1 : 8}
                required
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
                minLength={8}
                required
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
            {mode === "register"
              ? "Sign up with Gmail"
              : mode === "login"
                ? "Sign in"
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
            onClick={() => switchMode(mode === "register" ? "login" : mode === "login" ? "register" : "login")}
          >
            {mode === "register"
              ? "Already managing an assistant? Sign in"
              : mode === "login"
                ? "New here? Create an account"
                : "Back to sign in"}
          </button>
          <p className="hint">Staff or customers: use the chat link your document manager shared with you.</p>
        </form>
      )}
    </div>
  );
}
