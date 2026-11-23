import { useState } from "react";
import { copyText, shareUrl } from "../brand";

export default function ShareLink({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const url = shareUrl(slug);

  async function copy() {
    if (await copyText(url)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="sharelink">
      <label className="field grow">
        <span>Chat link for staff or customers</span>
        <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <button type="button" className="btn btn-ghost" onClick={() => void copy()}>
        {copied ? "Copied" : "Copy link"}
      </button>
      <a className="btn btn-ghost" href={url} target="_blank" rel="noreferrer">
        Open
      </a>
    </div>
  );
}
