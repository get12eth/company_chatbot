import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import type { EvalCase, EvalRun } from "../types";

export default function EvalPanel() {
  const [cases, setCases] = useState<EvalCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<EvalRun | null>(null);
  const [question, setQuestion] = useState("");
  const [expectedAnswer, setExpectedAnswer] = useState("");
  const [expectedSource, setExpectedSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setCases(await api.listEvals());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load evaluation cases.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function addCase(e: FormEvent) {
    e.preventDefault();
    if (!question.trim() || !expectedAnswer.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createEval(question, expectedAnswer, expectedSource);
      setCases((prev) => [created, ...prev]);
      setQuestion("");
      setExpectedAnswer("");
      setExpectedSource("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save test case.");
    } finally {
      setBusy(false);
    }
  }

  async function removeCase(id: string) {
    setError(null);
    try {
      await api.deleteEval(id);
      setCases((prev) => prev.filter((c) => c.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete test case.");
    }
  }

  async function runSuite() {
    setRunning(true);
    setError(null);
    try {
      setRunResult(await api.runEvals());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evaluation run failed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="panel scroll">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <p className="hint" style={{ margin: 0 }}>
          Build a test suite of 20–50 Q&amp;A pairs and run it after changing models, chunking, or prompts.
        </p>
        <button
          type="button"
          className="btn"
          onClick={() => void runSuite()}
          disabled={running || cases.length === 0}
        >
          {running ? "Running evaluation…" : `Run evaluation (${cases.length})`}
        </button>
      </div>

      <form className="group" onSubmit={(e) => void addCase(e)}>
        <legend>Add test Q&amp;A pair</legend>
        <label className="field">
          <span>Question</span>
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. How many days of paid annual leave do employees receive?"
            required
          />
        </label>
        <div className="row">
          <label className="field grow">
            <span>Expected answer / key facts</span>
            <input
              value={expectedAnswer}
              onChange={(e) => setExpectedAnswer(e.target.value)}
              placeholder="e.g. 20 days paid annual leave per calendar year"
              required
            />
          </label>
          <label className="field grow">
            <span>Expected source filename (optional)</span>
            <input
              value={expectedSource}
              onChange={(e) => setExpectedSource(e.target.value)}
              placeholder="e.g. HR Policy.pdf"
            />
          </label>
          <button className="btn" type="submit" disabled={busy}>
            Add case
          </button>
        </div>
      </form>

      {error && <p className="error" role="alert">{error}</p>}

      {runResult && (
        <>
          <div className="feedback-stats">
            <div className="stat-card">
              <span className="stat-label">Pass rate</span>
              <strong className={`stat-value ${runResult.pass_rate >= 0.8 ? "stat-up" : "stat-down"}`}>
                {Math.round(runResult.pass_rate * 100)}% ({runResult.passed}/{runResult.total})
              </strong>
            </div>
            <div className="stat-card">
              <span className="stat-label">Source recall</span>
              <strong className="stat-value stat-up">
                {runResult.source_recall !== null ? `${Math.round(runResult.source_recall * 100)}%` : "—"}
              </strong>
            </div>
            <div className="stat-card">
              <span className="stat-label">Avg latency</span>
              <strong className="stat-value">{(runResult.avg_latency_ms / 1000).toFixed(2)}s</strong>
            </div>
          </div>

          <ul className="doc-list">
            {runResult.results.map((r) => (
              <li key={r.id} className="feedback-row">
                <div className="feedback-row-head">
                  <div className="feedback-row-meta">
                    <span className={`badge ${r.passed ? "badge-strong" : "badge-danger"}`}>
                      {r.passed ? "PASS" : "FAIL"}
                    </span>
                    <span className="doc-meta">
                      Match: {Math.round(r.answer_score * 100)}% · {(r.latency_ms / 1000).toFixed(2)}s
                      {r.source_hit !== null && ` · Source: ${r.source_hit ? "hit" : "miss"}`}
                    </span>
                  </div>
                </div>
                <div className="feedback-question"><strong>Q:</strong> {r.question}</div>
                <div className="feedback-answer"><strong>Expected:</strong> {r.expected_answer}</div>
                <div className="feedback-answer"><strong>Actual:</strong> {r.actual_answer}</div>
                {r.retrieved_sources.length > 0 && (
                  <div className="doc-meta">Sources: {r.retrieved_sources.join(", ")}</div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {loading ? (
        <p className="empty">Loading test suite…</p>
      ) : cases.length === 0 ? (
        <p className="empty">No test cases yet. Add your first Q&amp;A pair above.</p>
      ) : (
        <ul className="doc-list">
          {cases.map((c) => (
            <li key={c.id} className="doc-row">
              <div>
                <div className="doc-name">{c.question}</div>
                <div className="doc-meta">
                  Expected: {c.expected_answer}
                  {c.expected_source ? ` · Source: ${c.expected_source}` : ""}
                </div>
              </div>
              <button className="btn btn-ghost" onClick={() => void removeCase(c.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
