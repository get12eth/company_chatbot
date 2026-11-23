import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { copyText, shareUrl } from "../brand";
import type { User } from "../types";

function randomPassword(length = 12): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export default function MembersPanel({ slug }: { slug: string }) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState("");

  const load = useCallback(async () => {
    try {
      setUsers(await api.listMembers());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load members.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const u = await api.createMember(username, password);
      setUsers((prev) => [...prev, u]);
      setCreated({ username: u.username, password });
      setUsername("");
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the member.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(u: User) {
    if (!window.confirm(`Remove ${u.username}? They will no longer be able to sign in.`)) return;
    try {
      await api.deleteMember(u.id);
      setUsers((prev) => prev.filter((x) => x.id !== u.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the member.");
    }
  }

  async function reset(u: User) {
    setError(null);
    try {
      await api.resetMemberPassword(u.id, resetPw);
      setCreated({ username: u.username, password: resetPw });
      setResetId(null);
      setResetPw("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset the password.");
    }
  }

  const signInText = (c: { username: string; password: string }) =>
    `Chat link: ${shareUrl(slug)}\nUsername: ${c.username}\nPassword: ${c.password}`;

  return (
    <section className="panel scroll">
      <p className="hint">
        These people sign in on the chat link and can only chat. They never see the document manager.
      </p>

      <form className="row add-member" onSubmit={add}>
        <label className="field grow">
          <span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="off" />
        </label>
        <label className="field grow">
          <span>Password (8+ characters)</span>
          <input value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="off" />
        </label>
        <button type="button" className="btn btn-ghost" onClick={() => setPassword(randomPassword())}>
          Generate
        </button>
        <button className="btn" type="submit" disabled={busy}>
          Add member
        </button>
      </form>

      {error && <p className="error" role="alert">{error}</p>}

      {created && (
        <div className="cred-card" role="status">
          <strong>Share these sign-in details now.</strong>
          <p className="hint">The password is not shown again. You can reset it later.</p>
          <pre>{signInText(created)}</pre>
          <div className="row">
            <button className="btn btn-ghost" onClick={() => void copyText(signInText(created))}>
              Copy details
            </button>
            <button className="btn btn-ghost" onClick={() => setCreated(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="empty">Loading…</p>
      ) : (
        <ul className="doc-list">
          {users.map((u) => (
            <li key={u.id} className="member-row">
              <div className="member-main">
                <span className="doc-name">{u.username}</span>
                <span className={`badge${u.role === "manager" ? " badge-strong" : ""}`}>
                  {u.role === "manager" ? "Document manager" : "Chat only"}
                </span>
              </div>
              {u.role === "member" &&
                (resetId === u.id ? (
                  <form
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void reset(u);
                    }}
                  >
                    <input
                      className="inline-input"
                      value={resetPw}
                      onChange={(e) => setResetPw(e.target.value)}
                      minLength={8}
                      required
                      autoFocus
                      placeholder="New password"
                      aria-label={`New password for ${u.username}`}
                    />
                    <button className="btn" type="submit">Save</button>
                    <button className="btn btn-ghost" type="button" onClick={() => setResetId(null)}>Cancel</button>
                  </form>
                ) : (
                  <div className="row">
                    <button
                      className="btn btn-ghost"
                      onClick={() => {
                        setResetId(u.id);
                        setResetPw(randomPassword());
                      }}
                    >
                      Reset password
                    </button>
                    <button className="btn btn-ghost" onClick={() => void remove(u)}>
                      Remove
                    </button>
                  </div>
                ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
