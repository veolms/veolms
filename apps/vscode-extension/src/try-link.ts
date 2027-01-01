import { normaliseSite } from "./sites.ts";

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Plain digits, no sign, fraction or leading zero; the length keeps the number safe.
const BLOCK_NUMBER = /^(0|[1-9]\d{0,5})$/;

export interface TryLink {
  site: string;
  courseId: string;
  lessonId: string;
  /** Which code block of the lesson's notes, counting from 0 in document order. */
  index: number;
}

/**
 * `<base>/try?...`: the address a note's "Try it" opens. `base` is this
 * extension's own address (`vscode://<publisher>.<name>`); the reading view
 * does not run `command:` links, so the link goes through the URI handler.
 */
export function tryLinkUri(base: string, args: TryLink): string {
  const query = new URLSearchParams({
    site: args.site,
    course: args.courseId,
    lesson: args.lessonId,
    index: String(args.index),
  });
  return `${base}/try?${query}`;
}

/** The open link for a lesson's quiz (the one `deeplink.ts` reads). */
export function quizLinkUri(
  base: string,
  args: Omit<TryLink, "index">,
): string {
  const query = new URLSearchParams({
    site: args.site,
    course: args.courseId,
    lesson: args.lessonId,
    kind: "quiz",
  });
  return `${base}/open?${query}`;
}

/**
 * The four things a Try it link names, or null for anything else. `uri` is the
 * whole address or just `/try?...`. A site must be one the learner already
 * added; ids must be plain ids; the block number must be a whole number.
 * Nothing in the link is ever used as a file name.
 */
export function parseTryLink(
  uri: string,
  knownSites: string[],
): TryLink | null {
  let url: URL;
  try {
    url = new URL(uri, "vscode://x");
  } catch {
    return null;
  }
  if (url.pathname !== "/try") return null;
  const params = url.searchParams;
  let site: string;
  try {
    site = normaliseSite(params.get("site") ?? "");
  } catch {
    return null;
  }
  const courseId = params.get("course") ?? "";
  const lessonId = params.get("lesson") ?? "";
  const index = params.get("index") ?? "";
  if (
    !knownSites.includes(site) ||
    !UUID.test(courseId) ||
    !UUID.test(lessonId) ||
    !BLOCK_NUMBER.test(index)
  )
    return null;
  return { site, courseId, lessonId, index: Number(index) };
}
