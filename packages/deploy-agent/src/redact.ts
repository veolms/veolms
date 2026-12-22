/**
 * Hides secrets in text before an AI sees it: server output can include
 * .env lines, connection strings, keys and the one-time setup key.
 */

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

const RULES: Array<[RegExp, string]> = [
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[hidden private key]",
  ],
  // NAME=value where the name says it is secret (.env, docker inspect, env).
  [
    /\b([A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|PRIVATE|CREDENTIAL|API_KEY|ACCESS_KEY|_KEY|_PASS|DATABASE_URL|DSN)[A-Z0-9_]*)(\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"']+)/g,
    "$1$2[hidden]",
  ],
  // "password": "…" in JSON.
  [
    /("(?:[a-zA-Z_]*(?:password|secret|token|apiKey|api_key|access_key|key_id|privateKey)[a-zA-Z_]*)"\s*:\s*)"[^"]*"/gi,
    '$1"[hidden]"',
  ],
  [/(\/setup#key=)[^\s"'<>]+/g, "$1[hidden]"],
  [/veo_setup_[A-Za-z0-9_-]+/g, "[hidden setup key]"],
  // user:password@ in URLs.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^:@\s/]+:)[^@\s]+@/gi, "$1[hidden]@"],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, "[hidden key]"],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, "[hidden key]"],
  [/\bxai-[A-Za-z0-9_-]{20,}/g, "[hidden key]"],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, "[hidden key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, "[hidden key]"],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/g, "$1[hidden]"],
];

/** Removes terminal colours and hides secrets. */
export function redact(text: string): string {
  let out = text.replace(ANSI, "").replace(/\r(?!\n)/g, "\n");
  for (const [pattern, replacement] of RULES)
    out = out.replace(pattern, replacement);
  return out;
}

/** Keeps the end of long output: errors are usually at the bottom. */
export function tail(text: string, max = 12_000): string {
  if (text.length <= max) return text;
  return `[… ${text.length - max} earlier characters cut …]\n${text.slice(-max)}`;
}

/** Finds the setup link the installer prints at the end. */
export function findSetupLink(text: string): string | null {
  const match = text
    .replace(ANSI, "")
    .match(/https:\/\/[^\s"'<>]+\/setup#key=veo_setup_[A-Za-z0-9_-]+/);
  return match ? match[0] : null;
}
