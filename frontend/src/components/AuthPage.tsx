import { useState, type FormEvent } from "react";
import { api, tokenStore } from "../api";
import { copyText } from "../brand";
import type { User } from "../types";

interface Props {
  onAuthed: (user: User, isNew: boolean) => Promise<void>;
}

export default function AuthPage({ onAuthed }: Props) {
  const [mode, setMode] = useState<"login" | "register" | "reset">("register");
  const [businessName, setBusinessName] = useState("");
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
        const res = await api.resetManagerPassword(username, recoveryCode, password);
        setIssuedCode(res.recovery_code);
        setPendingUser(null);
        setPassword("");
        setConfirmPassword("");
        setRecoveryCode("");
        setBusy(false);
        return;
      }
      const res =
        mode === "register"
          ? await api.register(username, password, businessName)
          : await api.login(username, password);
      tokenStore.set(res.access_token);
      if (mode === "register" && res.recovery_code) {
        setPendingUser(res.user);
        setIssuedCode(res.recovery_code);
        setBusy(false);
        return;
      }
      await onAuthed(res.user, mode === "register");
    } catch (err) {
      tokenStore.clear();
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-intro">
        <h1>An assistant that answers from your own documents</h1>
        <p>
          Set up your company or department, upload your files, shape how the assistant talks, then
          share one chat link. Your staff or customers sign up with their own username and password and
          can only chat. Only you manage the documents.
        </p>
      </div>

      {issuedCode ? (
        <div className="auth-card" role="status">
          <h2>Save your recovery code</h2>
          <p className="hint">
            {pendingUser
              ? "Store this one-time code somewhere safe. You will need it if you ever forget your password. It will not be shown again."
              : "Your password was updated and a new one-time recovery code was generated. Save it now before signing in."}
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
                  void onAuthed(pendingUser, true);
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
      ) : (
        <form className="auth-card" onSubmit={submit}>
          <h2>
            {mode === "register"
              ? "Create the document manager account"
              : mode === "login"
                ? "Document manager sign in"
                : "Reset forgotten password"}
          </h2>
          {mode === "register" && (
            <label className="field">
              <span>Company or department</span>
              <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} maxLength={120} required autoFocus />
            </label>
          )}
          <label className="field">
            <span>Username</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              autoFocus={mode !== "register"}
            />
            {mode === "register" && (
              <small className="hint">3 to 32 characters: letters, numbers, dots, dashes, underscores.</small>
            )}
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
              minLength={mode === "login" ? 1 : 8}
              required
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
                minLength={8}
                required
                autoComplete="new-password"
              />
            </label>
          )}
          {notice && <p className="hint" role="status">{notice}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn" type="submit" disabled={busy}>
            {mode === "register" ? "Create account" : mode === "login" ? "Sign in" : "Reset password"}
          </button>
          {mode === "login" && (
            <button type="button" className="link" onClick={() => switchMode("reset")}>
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
