import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { FeedbackSummary } from "../types";

type Filter = "attention" | "down" | "unanswered" | "up" | "all";

export default function FeedbackPanel() {
  const [data, setData] = useState<FeedbackSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("attention");

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.getFeedback());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load feedback.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!data) return [];
    if (filter === "all") return data.items;
    if (filter === "attention") {
      return data.items.filter((i) => i.rating === "down" || i.rating === "unanswered");
    }
    return data.items.filter((i) => i.rating === filter);
  }, [data, filter]);

  async function resolveItem(id: string) {
    setError(null);
    try {
      await api.deleteFeedback(id);
      setData((prev) => {
        if (!prev) return prev;
        const removed = prev.items.find((i) => i.id === id);
        return {
          total_up: prev.total_up - (removed?.rating === "up" ? 1 : 0),
          total_down: prev.total_down - (removed?.rating === "down" ? 1 : 0),
          total_unanswered: prev.total_unanswered - (removed?.rating === "unanswered" ? 1 : 0),
          items: prev.items.filter((i) => i.id !== id),
        };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove feedback item.");
    }
  }

  return (
    <section className="panel scroll">
      <p className="hint">
        Review poorly rated and unanswered questions so you know which documents to add or improve.
      </p>

      {error && <p className="error" role="alert">{error}</p>}

      {loading || !data ? (
        <p className="empty">Loading feedback…</p>
      ) : (
        <>
          <div className="feedback-stats">
            <div className="stat-card">
              <span className="stat-label">Helpful (👍)</span>
              <strong className="stat-value stat-up">{data.total_up}</strong>
            </div>
            <div className="stat-card">
              <span className="stat-label">Poorly rated (👎)</span>
              <strong className="stat-value stat-down">{data.total_down}</strong>
            </div>
            <div className="stat-card">
              <span className="stat-label">Unanswered</span>
              <strong className="stat-value stat-warn">{data.total_unanswered}</strong>
            </div>
          </div>

          <div className="feedback-filters" role="tablist" aria-label="Filter feedback">
            {(
              [
                ["attention", "Needs attention"],
                ["down", "Poorly rated"],
                ["unanswered", "Unanswered"],
                ["up", "Helpful"],
                ["all", "All"],
              ] as [Filter, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={filter === id}
                className={`filter-pill${filter === id ? " is-active" : ""}`}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <p className="empty">No items in this view yet.</p>
          ) : (
            <ul className="doc-list">
              {filtered.map((item) => (
                <li key={item.id} className="feedback-row">
                  <div className="feedback-row-head">
                    <div className="feedback-row-meta">
                      <span
                        className={`badge ${
                          item.rating === "up"
                            ? "badge-strong"
                            : item.rating === "down"
                              ? "badge-danger"
                              : "badge-warn"
                        }`}
                      >
                        {item.rating === "up"
                          ? "👍 Helpful"
                          : item.rating === "down"
                            ? "👎 Poorly rated"
                            : "Unanswered"}
                      </span>
                      <span className="doc-meta">
                        {item.username} · {new Date(item.created_at).toLocaleString()}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost feedback-resolve-btn"
                      onClick={() => void resolveItem(item.id)}
                    >
                      Dismiss
                    </button>
                  </div>
                  <div className="feedback-question">
                    <strong>Q:</strong> {item.question}
                  </div>
                  <div className="feedback-answer">
                    <strong>A:</strong> {item.answer}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
