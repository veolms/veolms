import { relayScript } from "./webview-script.ts";

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => escapes[c]!);

const head = (policy: string, nonce: string, css: string) =>
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${nonce}">${css}</style>
</head>`;

/**
 * The panel around the site's page: one frame, allowed to show only the
 * site's own origin; the only script is the relay (by nonce), no remote code.
 * `address` is the embed address (see panel.ts), and `site` its origin.
 */
export function renderPanelHtml({
  nonce,
  site,
  address,
}: {
  nonce: string;
  site: string;
  address: string;
}): string {
  if (new URL(site).origin !== site) throw new Error("Not a site origin.");
  const policy = `default-src 'none'; frame-src ${site}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`;
  return `${head(policy, nonce, "html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0}")}
<body>
<iframe id="page" title="VeoLMS" src="${escapeHtml(address)}"></iframe>
<script nonce="${nonce}">${relayScript(site)}</script>
</body>
</html>`;
}

/** A plain message in place of the page: never a blank frame. No script, no frame. */
export function renderMessageHtml({
  nonce,
  message,
}: {
  nonce: string;
  message: string;
}): string {
  const policy = `default-src 'none'; style-src 'nonce-${nonce}'`;
  return `${head(policy, nonce, "body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:1.5rem;line-height:1.5}")}
<body>
<p>${escapeHtml(message)}</p>
</body>
</html>`;
}
