import { useCallback, useEffect, useState, type DragEvent, type FormEvent } from "react";
import { api } from "../api";
import type { DocInfo } from "../types";

const ACCEPT = ".pdf,.txt,.md,.docx,.odt,.csv,.xlsx,.pptx";

export default function DocumentsPanel() {
  const [docs, setDocs] = useState<DocInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlBusy, setUrlBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDocs(await api.listDocuments());
    } catch (err) {
      setProblems([err instanceof Error ? err.message : "Could not load documents."]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setProblems([]);
    void load();
  }, [load]);

  async function upload(files: File[]) {
    if (!files.length) return;
    setUploading(true);
    setProblems([]);
    try {
      const result = await api.uploadDocuments(files);
      setDocs((prev) => [...result.ingested, ...prev]);
      setProblems(result.errors.map((e) => `${e.filename}: ${e.detail}`));
    } catch (err) {
      setProblems([err instanceof Error ? err.message : "Upload failed."]);
    } finally {
      setUploading(false);
    }
  }

  async function addUrl(e: FormEvent) {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed || urlBusy) return;
    setUrlBusy(true);
    setProblems([]);
    try {
      const info = await api.ingestUrl(trimmed);
      setDocs((prev) => [info, ...prev]);
      setUrlInput("");
    } catch (err) {
      setProblems([err instanceof Error ? err.message : "Could not fetch that URL."]);
    } finally {
      setUrlBusy(false);
    }
  }

  async function remove(doc: DocInfo) {
    if (!window.confirm(`Remove "${doc.filename}" from your knowledge base?`)) return;
    try {
      await api.deleteDocument(doc.doc_id);
      setDocs((prev) => prev.filter((d) => d.doc_id !== doc.doc_id));
    } catch (err) {
      setProblems([err instanceof Error ? err.message : "Could not remove the document."]);
    }
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragOver(false);
    void upload(Array.from(e.dataTransfer.files));
  }

  return (
    <section className="panel documents">
      <label
        className={`dropzone${dragOver ? " is-over" : ""}${uploading ? " is-busy" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <input
          type="file"
          multiple
          accept={ACCEPT}
          disabled={uploading}
          onChange={(e) => {
            void upload(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <strong>{uploading ? "Reading and indexing…" : "Add your business documents"}</strong>
        <span>
          {uploading
            ? "Large files take a while on CPU. Keep this tab open."
            : "Drop PDF, DOCX, PPTX, XLSX, CSV, TXT or MD files here, or choose them."}
        </span>
      </label>

      <form className="url-ingest-bar" onSubmit={(e) => void addUrl(e)}>
        <input
          type="url"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="Or index a webpage URL (e.g. https://yourcompany.com/faq)"
          aria-label="Website URL to index"
          disabled={urlBusy}
          required
        />
        <button className="btn" type="submit" disabled={urlBusy || !urlInput.trim()}>
          {urlBusy ? "Indexing…" : "Add URL"}
        </button>
      </form>

      {problems.length > 0 && (
        <ul className="error-list" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      {loading ? (
        <p className="empty">Loading documents…</p>
      ) : docs.length === 0 ? (
        <p className="empty">No documents yet. Chat answers come only from what you add here.</p>
      ) : (
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.doc_id} className="doc-row">
              <div>
                <div className="doc-name">{d.filename}</div>
                <div className="doc-meta">
                  {d.chunks} passages, added {new Date(d.uploaded_at).toLocaleString()}
                </div>
              </div>
              <button className="btn btn-ghost" onClick={() => void remove(d)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
