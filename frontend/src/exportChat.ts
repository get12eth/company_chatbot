import type { ChatMessage } from "./types";

function slugifyFilename(title: string): string {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return clean || "chat-export";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function exportChatAsMarkdown(
  title: string,
  botName: string,
  messages: ChatMessage[],
): void {
  const lines: string[] = [
    `# ${title || "Chat export"}`,
    "",
    `_Exported ${new Date().toLocaleString()}_`,
    "",
    "---",
    "",
  ];

  for (const m of messages) {
    lines.push(`### ${m.role === "user" ? "You" : botName}`);
    lines.push("");
    lines.push(m.content);
    lines.push("");
    if (m.sources && m.sources.length > 0 && !m.error) {
      lines.push("**Sources:**");
      for (const s of m.sources) {
        const page = s.page != null ? ` (p. ${s.page})` : "";
        lines.push(`- ${s.filename}${page}`);
      }
      lines.push("");
    }
  }

  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slugifyFilename(title)}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportChatAsPdf(
  title: string,
  botName: string,
  messages: ChatMessage[],
): void {
  const win = window.open("", "_blank", "width=900,height=720");
  if (!win) {
    window.alert("Please allow pop-ups to export as PDF.");
    return;
  }

  const bodyHtml = messages
    .map((m) => {
      const role = m.role === "user" ? "You" : botName;
      const sourcesHtml =
        m.sources && m.sources.length > 0 && !m.error
          ? `<div class="sources"><strong>Sources:</strong> ${m.sources
              .map((s) => escapeHtml(s.page != null ? `${s.filename} (p. ${s.page})` : s.filename))
              .join(" · ")}</div>`
          : "";
      return `
        <section class="msg ${m.role}">
          <div class="role">${escapeHtml(role)}</div>
          <div class="content">${escapeHtml(m.content)}</div>
          ${sourcesHtml}
        </section>
      `;
    })
    .join("");

  win.document.write(`<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title || "Chat export")}</title>
  <style>
    body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #17202a; max-width: 760px; margin: 32px auto; padding: 0 20px; line-height: 1.6; }
    h1 { font-size: 24px; margin: 0 0 4px; }
    .meta { color: #5c6875; font-size: 13px; margin-bottom: 24px; border-bottom: 1px solid #e4e8ec; padding-bottom: 12px; }
    .msg { margin-bottom: 20px; page-break-inside: avoid; }
    .role { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #1f7a63; margin-bottom: 4px; }
    .msg.user .role { color: #5c6875; }
    .content { white-space: pre-wrap; font-size: 14.5px; }
    .msg.user .content { background: #f3f5f7; padding: 10px 14px; border-radius: 10px; }
    .sources { margin-top: 8px; font-size: 12.5px; color: #5c6875; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title || "Chat export")}</h1>
  <div class="meta">Exported ${escapeHtml(new Date().toLocaleString())}</div>
  ${bodyHtml}
</body>
</html>`);
  win.document.close();
  win.focus();
  win.setTimeout(() => win.print(), 200);
}
