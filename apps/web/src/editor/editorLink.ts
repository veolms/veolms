export interface EditorExtension {
  id: string;
  name: "ProCodrr" | "VeoLMS";
}

const EXTENSIONS: Record<string, EditorExtension> = {
  "procodrr.procodrr": { id: "procodrr.procodrr", name: "ProCodrr" },
  "veolms.veolms": { id: "veolms.veolms", name: "VeoLMS" },
};

/**
 * The procodrr.com deploy ships the ProCodrr extension; every other site uses
 * VeoLMS. `VITE_EDITOR_EXTENSION` overrides this for every site (for testing a
 * build against a local site); any other value is ignored.
 */
export function editorExtensionFor(siteOrigin: string): EditorExtension {
  const configured = import.meta.env.VITE_EDITOR_EXTENSION ?? "";
  if (Object.hasOwn(EXTENSIONS, configured)) return EXTENSIONS[configured]!;
  return siteOrigin === "https://procodrr.com"
    ? EXTENSIONS["procodrr.procodrr"]!
    : EXTENSIONS["veolms.veolms"]!;
}

export function extensionStoreLinks(id: string): {
  marketplace: string;
  openVsx: string;
} {
  return {
    marketplace: `https://marketplace.visualstudio.com/items?itemName=${id}`,
    openVsx: `https://open-vsx.org/extension/${id.replace(".", "/")}`,
  };
}

/** The editors that can take a sign-in: their address scheme. */
export type EditorApp =
  "vscode" | "vscode-insiders" | "cursor" | "antigravity-ide";

type Editor = { app: EditorApp; name: string };

/** The editors a lesson can be opened in, as the menus list them. */
export const EDITORS: readonly Editor[] = [
  { app: "vscode", name: "VS Code" },
  { app: "antigravity-ide", name: "Antigravity" },
];

const KNOWN_EDITORS: readonly Editor[] = [
  ...EDITORS,
  { app: "vscode-insiders", name: "VS Code Insiders" },
  { app: "cursor", name: "Cursor" },
];

/**
 * The editor an address says the learner came from (`app=`), only if the site
 * knows it: a link's scheme is never taken from the address itself.
 */
export function editorFor(app: string | null): Editor | undefined {
  return KNOWN_EDITORS.find((editor) => editor.app === app);
}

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
  return `${app}://${editorExtensionFor(siteOrigin).id}/auth?${query}`;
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

/** What the editor is asked to open: a lesson's notes or quiz, or one of its labs. */
export type EditorOpenTarget = { courseId: string; lessonId: string } & (
  { kind: "notes" | "quiz" } | { kind: "lab"; labId: string }
);

/**
 * The link the extension handles to open a lesson's notes, quiz or lab in the
 * editor: the website's own origin (never a fixed domain) and the ids. It
 * names no page: the extension finds the page from the course's outline.
 */
export function buildEditorOpenLink(
  app: EditorApp,
  siteOrigin: string,
  target: EditorOpenTarget,
): string {
  const query = new URLSearchParams({
    site: siteOrigin,
    course: target.courseId,
    lesson: target.lessonId,
    kind: target.kind,
  });
  if (target.kind === "lab") query.set("lab", target.labId);
  return `${app}://${editorExtensionFor(siteOrigin).id}/open?${query}`;
}
