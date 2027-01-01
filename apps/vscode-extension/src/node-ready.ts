export const NODE_LINK = {
  label: "Download Node.js",
  url: "https://nodejs.org",
};

const NO_NODE =
  "Node.js is not on this computer yet. Your code still runs, with the copy inside VS Code. To use the node and npm commands yourself, install Node.js, then close and reopen VS Code.";

/** Told once, the first time code runs with VS Code's copy. */
export const HEADS_UP =
  "Node.js is not on this computer, so your code runs with the copy inside VS Code. Install Node.js to use the node and npm commands yourself.";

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
