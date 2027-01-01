/**
 * The page a person was on before they opened Chats: a problem they tell the
 * Veo Agent about is mostly there. Kept in this tab only.
 */
const KEPT_MS = 30 * 60_000;
let last: { path: string; at: number } | null = null;

/** Called on every page change, and once more as each page is left. */
export function notePage(pathname: string) {
  if (/^\/(?:chat|messages)(?:\/|$)/.test(pathname)) return;
  last = { path: pathname, at: Date.now() };
}

export const pageBeforeChat = () =>
  last && Date.now() - last.at < KEPT_MS ? last.path : undefined;
