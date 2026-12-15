/** The editors that can take a sign-in: their address scheme (veolms.veolms is the extension). */
export type EditorApp = "vscode" | "antigravity";

/**
 * The link the extension handles to finish signing in: the website's own
 * origin (never a fixed domain) and the one-time code.
 */
export function buildEditorSignInLink(
  app: EditorApp,
  siteOrigin: string,
  code: string,
): string {
  const query = new URLSearchParams({ site: siteOrigin, code });
  return `${app}://veolms.veolms/auth?${query}`;
}
