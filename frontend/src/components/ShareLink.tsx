import { useState } from "react";
import { copyText, shareUrl } from "../brand";

interface Props {
  slug: string;
  accentColor?: string;
  botName?: string;
}

export default function ShareLink({ slug, accentColor = "#1f7a63", botName = "Assistant" }: Props) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const url = shareUrl(slug);
  const widgetUrl = `${window.location.origin}/widget.js`;
  const snippet = `<script src="${widgetUrl}"\n  data-slug="${slug}" data-color="${accentColor}" data-title="${botName}" defer></script>`;

  async function copyLink() {
    if (await copyText(url)) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  }

  async function copySnippet() {
    if (await copyText(snippet)) {
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 2000);
    }
  }

  return (
    <div style={{ display: "grid", gap: "12px" }}>
      <div className="sharelink">
        <label className="field grow">
          <span>Chat link for staff or customers</span>
          <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        </label>
        <button type="button" className="btn btn-ghost" onClick={() => void copyLink()}>
          {copiedLink ? "Copied" : "Copy link"}
        </button>
        <a className="btn btn-ghost" href={url} target="_blank" rel="noreferrer">
          Open
        </a>
      </div>

      <div className="sharelink">
        <label className="field grow">
          <span>Embed as a floating chat bubble on your website</span>
          <textarea
            readOnly
            rows={2}
            value={snippet}
            onFocus={(e) => e.currentTarget.select()}
            style={{ fontFamily: "var(--mono)", fontSize: "12.5px" }}
          />
        </label>
        <button type="button" className="btn btn-ghost" onClick={() => void copySnippet()}>
          {copiedSnippet ? "Copied" : "Copy snippet"}
        </button>
      </div>
    </div>
  );
}
