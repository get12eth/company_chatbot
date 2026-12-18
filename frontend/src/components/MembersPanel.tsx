import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { User } from "../types";

export default function MembersPanel() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  async function remove(u: User) {
    if (!window.confirm(`Remove ${u.username}? They will no longer be able to sign in.`)) return;
    setError(null);
    try {
      await api.deleteMember(u.id);
      setUsers((prev) => prev.filter((x) => x.id !== u.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the member.");
    }
  }

  return (
    <section className="panel scroll">
      <p className="hint">
        Members sign up using the invited chat link and can only chat. They never see the document manager.
      </p>

      {error && <p className="error" role="alert">{error}</p>}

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
              {u.role === "member" && (
                <div className="row">
                  <button className="btn btn-ghost" onClick={() => void remove(u)}>
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
