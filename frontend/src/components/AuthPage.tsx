import { useState, type FormEvent } from "react";
import { api, tokenStore } from "../api";
import type { User } from "../types";

interface Props {
  onAuthed: (user: User, isNew: boolean) => Promise<void>;
}

export default function AuthPage({ onAuthed }: Props) {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [businessName, setBusinessName] = useState("");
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
        mode === "register"
          ? await api.register(username, password, businessName)
          : await api.login(username, password);
      tokenStore.set(res.access_token);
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
          share one chat link. Your staff or customers sign in with their own username and password and
          can only chat. Only you manage the documents.
        </p>
      </div>

      <form className="auth-card" onSubmit={submit}>
        <h2>{mode === "register" ? "Create the document manager account" : "Document manager sign in"}</h2>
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
            autoFocus={mode === "login"}
          />
          {mode === "register" && (
            <small className="hint">3 to 32 characters: letters, numbers, dots, dashes, underscores.</small>
          )}
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={mode === "register" ? 8 : 1}
            required
            autoComplete={mode === "register" ? "new-password" : "current-password"}
          />
          {mode === "register" && <small className="hint">At least 8 characters.</small>}
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn" type="submit" disabled={busy}>
          {mode === "register" ? "Create account" : "Sign in"}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            setMode(mode === "register" ? "login" : "register");
            setError(null);
          }}
        >
          {mode === "register" ? "Already managing an assistant? Sign in" : "New here? Create an account"}
        </button>
        <p className="hint">Staff or customers: use the chat link your document manager shared with you.</p>
      </form>
    </div>
  );
}
