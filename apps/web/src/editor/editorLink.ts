/** The editors that can take a sign-in: their address scheme (veolms.veolms is the extension). */
export type EditorApp = "vscode" | "antigravity";

/**
 * The link the extension handles to finish signing in: the website's own
 * origin (never a fixed domain), the one-time code and, when the extension
 * started this sign-in, the `state` it sent, handed back unchanged.
 */
export function buildEditorSignInLink(
  app: EditorApp,
  siteOrigin: string,
  code: string,
  state?: string,
): string {
  const query = new URLSearchParams({ site: siteOrigin, code });
  if (state) query.set("state", state);
  return `${app}://veolms.veolms/auth?${query}`;
}

/**
 * Where the editor's frame address (`/editor/frame?next=…`) sends the page:
 * `next` on this website, marked `embed=editor`; null for anything else.
 * The same rule as the API's `sameSitePath` (editor-token.controller.ts): a
 * single leading slash, no backslash, no control character (a browser drops
 * tabs and line breaks inside an address, so "/\t/host" would mean "//host").
 */
export function embeddedPagePath(next: string | null): string | null {
  if (!next || !/^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/u.test(next)) {
    return null;
  }
  const base = new URL("https://site.invalid");
  const target = new URL(next, base);
  // "/.//host" and "/a/..//host" lose their dot segments when parsed and
  // become "//host", another website.
  if (target.origin !== base.origin || target.pathname.startsWith("//")) {
    return null;
  }
  target.searchParams.set("embed", "editor");
  return `${target.pathname}${target.search}${target.hash}`;
}

/**
 * The link the extension handles to open a lesson's notes or quiz in the
 * editor: the website's own origin (never a fixed domain) and the ids of the
 * lesson. It names no page: the extension finds the page from the course's
 * outline.
 */
export function buildEditorOpenLink(
  app: EditorApp,
  siteOrigin: string,
  lesson: { courseId: string; lessonId: string; kind: "notes" | "quiz" },
): string {
  const query = new URLSearchParams({
    site: siteOrigin,
    course: lesson.courseId,
    lesson: lesson.lessonId,
    kind: lesson.kind,
  });
  return `${app}://veolms.veolms/open?${query}`;
}
