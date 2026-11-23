import { useState, type FormEvent } from "react";
import { api } from "../api";
import { brandStyle } from "../brand";
import type { Business, BusinessSettings } from "../types";
import ShareLink from "./ShareLink";

const TONES = ["Professional", "Friendly", "Concise", "Detailed"];

interface Props {
  business: Business;
  onSaved: (b: Business) => void;
  onDeleted: () => void;
}

function toSettings(b: Business): BusinessSettings {
  const settings: Partial<Business> = { ...b };
  delete settings.id;
  delete settings.slug;
  return settings as BusinessSettings;
}

export default function AssistantSettings({ business, onSaved, onDeleted }: Props) {
  const [form, setForm] = useState<BusinessSettings>(() => toSettings(business));
  const [starters, setStarters] = useState(business.starter_questions.join("\n"));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof BusinessSettings>(key: K, value: BusinessSettings[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  const starterList = starters.split("\n").map((q) => q.trim()).filter(Boolean).slice(0, 4);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateBusiness({
        ...form,
        name: form.name.trim(),
        bot_name: form.bot_name.trim() || "Assistant",
        starter_questions: starterList,
      });
      onSaved(updated);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the settings.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAll() {
    if (
      !window.confirm(
        "Delete this assistant, every account in it, all uploaded documents and their search index? This cannot be undone.",
      )
    )
      return;
    setBusy(true);
    try {
      await api.deleteBusiness();
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the assistant.");
      setBusy(false);
    }
  }

  return (
    <section className="panel scroll">
      <ShareLink slug={business.slug} />

      <form className="settings" onSubmit={submit}>
        <fieldset className="group">
          <legend>Assistant identity</legend>
          <label className="field">
            <span>Company or department</span>
            <input value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={120} required />
          </label>
          <div className="row">
            <label className="field grow">
              <span>Assistant name</span>
              <input value={form.bot_name} onChange={(e) => set("bot_name", e.target.value)} maxLength={40} required />
            </label>
            <label className="field">
              <span>Colour</span>
              <input type="color" value={form.accent_color} onChange={(e) => set("accent_color", e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>Welcome message</span>
            <textarea rows={2} value={form.welcome_message} onChange={(e) => set("welcome_message", e.target.value)} maxLength={500} />
          </label>
          <label className="field">
            <span>Suggested questions (one per line, up to 4)</span>
            <textarea
              rows={3}
              value={starters}
              onChange={(e) => {
                setStarters(e.target.value);
                setSaved(false);
              }}
            />
          </label>

          <div className="preview" style={brandStyle(form.accent_color)} aria-label="Preview of the chat greeting">
            <div className="preview-title">{form.bot_name || "Assistant"}</div>
            <p>{form.welcome_message || `Hi, I'm ${form.bot_name || "Assistant"}. Ask me about ${form.name || "us"}.`}</p>
            <div className="starters">
              {starterList.map((q) => (
                <span className="chip" key={q}>{q}</span>
              ))}
            </div>
          </div>
        </fieldset>

        <fieldset className="group">
          <legend>Behaviour</legend>
          <div className="row">
            <label className="field grow">
              <span>Tone</span>
              <select value={form.tone} onChange={(e) => set("tone", e.target.value)}>
                {TONES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="field grow">
              <span>Reply language</span>
              <input value={form.language} onChange={(e) => set("language", e.target.value)} maxLength={40} placeholder="Same as the question" />
            </label>
          </div>
          <label className="field">
            <span>Answer rules</span>
            <textarea
              rows={3}
              value={form.instructions}
              onChange={(e) => set("instructions", e.target.value)}
              maxLength={2000}
              placeholder="Limits or formats to follow, for example: keep answers under 100 words and name the policy you quote."
            />
          </label>
          <label className="field">
            <span>Message when nothing relevant is found</span>
            <input value={form.fallback_message} onChange={(e) => set("fallback_message", e.target.value)} maxLength={500} />
          </label>
          <div className="row">
            <label className="field grow">
              <span>Passages per answer ({form.top_k})</span>
              <input type="range" min={1} max={10} value={form.top_k} onChange={(e) => set("top_k", Number(e.target.value))} />
            </label>
            <label className="field grow">
              <span>Creativity ({form.temperature.toFixed(1)})</span>
              <input type="range" min={0} max={1} step={0.1} value={form.temperature} onChange={(e) => set("temperature", Number(e.target.value))} />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={form.show_sources} onChange={(e) => set("show_sources", e.target.checked)} />
            Show chat users which documents an answer came from
          </label>
        </fieldset>

        <fieldset className="group">
          <legend>Access</legend>
          <label className="check">
            <input type="checkbox" checked={form.allow_signup} onChange={(e) => set("allow_signup", e.target.checked)} />
            Let people create their own chat account from the link
          </label>
          <p className="hint">
            When this is off, only accounts you add on the Members tab can sign in. Chat accounts can
            never upload or see documents.
          </p>
        </fieldset>

        {error && <p className="error" role="alert">{error}</p>}
        <div className="save-bar">
          <button className="btn" type="submit" disabled={busy}>
            Save changes
          </button>
          {saved && <span className="hint" role="status">Saved</span>}
        </div>
      </form>

      <div className="danger-zone">
        <div>
          <strong>Delete this assistant</strong>
          <p className="hint">Removes the accounts, uploaded files and search index for {business.name}.</p>
        </div>
        <button className="btn btn-danger" onClick={() => void deleteAll()} disabled={busy}>
          Delete everything
        </button>
      </div>
    </section>
  );
}
