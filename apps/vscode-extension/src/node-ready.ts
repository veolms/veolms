export const NO_NODE =
  "Node.js is not on this computer yet. Install it, then close and reopen VS Code.";

/** What Get started says about Node.js; `version` is what `node -v` printed, if it ran. */
export function nodeWords(r: { version?: string }): {
  ready: boolean;
  text: string;
} {
  const version = r.version?.trim().replace(/^v/, "");
  return version
    ? { ready: true, text: `Node.js ${version} is ready.` }
    : { ready: false, text: NO_NODE };
}
