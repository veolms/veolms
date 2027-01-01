import { normaliseSite, type SiteList } from "./sites.ts";
import type { StoredToken } from "./tokens.ts";
import type { OpenArgs } from "./tree-model.ts";
import { parseTryLink, UUID, type TryLink } from "./try-link.ts";

const PENDING_MS = 10 * 60_000;

export interface DeepLinkDeps {
  sites: Pick<SiteList, "list" | "add" | "setActive">;
  tokens: { get(site: string): Promise<StoredToken | undefined> };
  startSignIn(origin: string): Promise<void>;
  /** A modal yes/no. */
  confirm(message: string): PromiseLike<boolean>;
  showError(message: string): void;
  /** Open the lesson: notes and quizzes inside VS Code (looked up in the outline). */
  open(args: OpenArgs): Promise<void>;
  /** Put a note's code example in a file and open it. It never runs it. */
  tryIt(link: TryLink): Promise<void>;
  now(): number;
  /** The one site this build opens, or null for any site. */
  fixedSite: string | null;
}

/**
 * `vscode://veolms.veolms/open?site=<origin>&course=<id>&lesson=<id>&kind=notes|quiz`
 * or `...&kind=lab&lab=<assignmentId>` (and the same with the other editors'
 * schemes: `cursor://`, `antigravity-ide://` and so on). The link names a lesson
 * and at most one of its labs; it never names a page: what opens is found in the
 * course's outline.
 *
 * `.../try?site=<origin>&course=<id>&lesson=<id>&index=<n>` is a note's "Try it":
 * it names the n-th code example of a lesson's notes. It works only for a site
 * the learner already added and is signed in to, and it never runs the code.
 */
export function createDeepLink(deps: DeepLinkDeps) {
  // In memory on purpose: after a restart the learner presses the button again.
  let pending: { args: OpenArgs; at: number } | undefined;

  async function handleTry(uri: {
    path: string;
    query: string;
  }): Promise<void> {
    const link = parseTryLink(`${uri.path}?${uri.query}`, deps.sites.list());
    if (!link)
      return deps.showError(
        "Could not open the link: it does not name a code example.",
      );
    // Never starts a sign-in or adds a site: only a site the learner is in already.
    if (!(await deps.tokens.get(link.site)))
      return deps.showError(
        `Sign in to ${new URL(link.site).host} first, then press Try it again.`,
      );
    await deps.tryIt(link);
  }

  async function handleUri(uri: {
    path: string;
    query: string;
  }): Promise<void> {
    if (uri.path === "/try") return handleTry(uri);
    if (uri.path !== "/open") return;
    const params = new URLSearchParams(uri.query);
    const refuse = () =>
      deps.showError(
        `This extension opens ${new URL(deps.fixedSite!).host} only.`,
      );
    let origin: string;
    try {
      origin = normaliseSite(params.get("site") ?? "");
    } catch (error) {
      // A fixed-site build gives one answer for any other address.
      if (deps.fixedSite) return refuse();
      deps.showError(`Could not open the link: ${(error as Error).message}`);
      return;
    }
    const courseId = params.get("course") ?? "";
    const lessonId = params.get("lesson") ?? "";
    const kind = params.get("kind");
    const lab = params.get("lab") ?? "";
    if (
      !UUID.test(courseId) ||
      !UUID.test(lessonId) ||
      (kind !== "notes" && kind !== "quiz" && kind !== "lab") ||
      (kind === "lab" && !UUID.test(lab))
    ) {
      deps.showError("Could not open the link: it does not name a lesson.");
      return;
    }
    const args: OpenArgs = { site: origin, courseId, lessonId, kind };
    if (kind === "lab") args.assignmentId = lab;

    if (deps.fixedSite && origin !== deps.fixedSite) return refuse();

    if (!deps.sites.list().includes(origin)) {
      if (!(await deps.confirm(`Add ${origin} and sign in?`))) return;
      await deps.sites.add(origin);
    }
    await deps.sites.setActive(origin);
    if (!(await deps.tokens.get(origin))) {
      pending = { args, at: deps.now() };
      await deps.startSignIn(origin);
      return;
    }
    await deps.open(args);
  }

  /** The sign-in link came back: open the lesson the learner clicked, once, if they are in now. */
  async function resume(): Promise<void> {
    const waiting = pending;
    if (!waiting) return;
    if (deps.now() - waiting.at > PENDING_MS) {
      pending = undefined;
      return;
    }
    if (!(await deps.tokens.get(waiting.args.site))) return;
    pending = undefined;
    await deps.open(waiting.args);
  }

  return { handleUri, resume };
}

export type DeepLink = ReturnType<typeof createDeepLink>;
