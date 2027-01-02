/**
 * Which requests of a run are kept, and what is kept of each. Pure; unit
 * tests are in scripts/player-gate/requests.test.ts.
 *
 * The query string is never kept: on lesson files it carries the playback
 * token. Some lessons carry it in the path instead (`/t/<token>/`); that
 * part is replaced. Only "a token was there" is recorded.
 */
import { createHash } from "node:crypto";

import type { RecordedRequest } from "./types.ts";

/** Query parameters that carry the playback token. */
const TOKEN_PARAMETERS = ["t", "veo_token"];

/** A playback token in the path. Anything in that place is taken for one. */
const PATH_TOKEN = /\/t\/[^/]+\//u;
export const withoutPathToken = (text: string): string =>
  text.replace(new RegExp(PATH_TOKEN, "gu"), "/t/_/");

const MANIFEST = /\.(?:mpd|m3u8)$/iu;
const MEDIA_FILE = /\.(?:m4s|m4a|m4v|mp4|cmfv|cmfa|ts|aac|webm)$/iu;
/** The player library's own file, as the web build names it. */
const PLAYER_LIBRARY = /\/shaka-player[^/]*\.js$/iu;

export type RequestKind = RecordedRequest["kind"];

export interface ClassifiedRequest {
  kind: RequestKind;
  host: string;
  path: string;
  hasToken: boolean;
}

/**
 * `null` for a request the gate does not keep (pictures, API calls, other
 * scripts). `isPageLoad`: the browser says this request loads the page
 * itself.
 */
export function classifyRequest(
  url: string,
  isPageLoad = false,
): ClassifiedRequest | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const path = withoutPathToken(parsed.pathname);
  const file = path.split("/").pop() ?? "";
  let kind: RequestKind | null = null;
  if (isPageLoad) kind = "document";
  else if (MANIFEST.test(path)) kind = "manifest";
  else if (MEDIA_FILE.test(path))
    kind = /init/iu.test(file) ? "init" : "segment";
  else if (/\/drm\//iu.test(path)) kind = "key";
  else if (PLAYER_LIBRARY.test(path)) kind = "library";
  if (!kind) return null;
  return {
    kind,
    host: parsed.host,
    path,
    hasToken:
      PATH_TOKEN.test(parsed.pathname) ||
      TOKEN_PARAMETERS.some((name) => parsed.searchParams.has(name)),
  };
}

/** An address that is safe to print: no query string, no fragment. */
export function withoutQuery(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/u)[0] ?? "";
  }
}

export type Scrub = (text: string) => string;

/**
 * Makes the one cleaner for everything the gate writes down or prints
 * (errors, reasons, what the page reports). The repository and its results
 * may hold no address of a real site: a lesson's path becomes its name
 * ("lesson A"), any other address shrinks to its file name, and queries and
 * tokens go. Safe to run over JSON text: it never touches a quote or a
 * backslash.
 */
export function makeScrub(
  origin: string | null,
  lessons: [path: string, name: string][],
  /** Other hosts to keep out, e.g. the media host. May grow during a run. */
  hosts: Set<string> = new Set(),
): Scrub {
  const literal = (text: string) =>
    text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  // The longest path first: one lesson's path can begin another's.
  const named = [...lessons]
    .sort((a, b) => b[0].length - a[0].length)
    .map(
      ([path, name]) =>
        [new RegExp(`${literal(path)}(?![\\w-])`, "gu"), name] as const,
    );
  const host = origin ? new URL(origin).host : null;
  // The course's name: the part of a lesson's path before its last one. It
  // also stands in the player's lesson ids and in the site's API paths.
  const courses = [
    ...new Set(lessons.map(([path]) => path.split("/").filter(Boolean).at(-2))),
  ]
    .filter((name): name is string => name !== undefined && name.length >= 3)
    .map((name) => new RegExp(`(?<![\\w])${literal(name)}(?![\\w]|":)`, "gu"));
  return (text) => {
    let clean = text
      // An address inside another one, percent-encoded.
      .replace(/https?%3A%2F%2F[^\s"'\\)<>&]+/giu, "<address>")
      .replace(/https?:\/\/[^\s"'\\)<>]+/giu, (address) => {
        try {
          const parsed = new URL(address);
          return parsed.host === host
            ? `<site>${parsed.pathname}`
            : `<address>/${parsed.pathname.split("/").pop() ?? ""}`;
        } catch {
          return "<address>";
        }
      });
    if (host) clean = clean.replaceAll(host, "<site>");
    for (const [pattern, name] of named) clean = clean.replace(pattern, name);
    for (const course of courses) clean = clean.replace(course, "<course>");
    for (const other of hosts) clean = clean.replaceAll(other, "<host>");
    return withoutPathToken(clean)
      .replace(/(Bearer\s+)[\w.~+/=-]+/giu, "$1…")
      .replace(/(token["']?\s*[=:]\s*["']?)[\w.~+/=-]{8,}/giu, "$1…")
      .replace(/\?[^\s"'\\)]*/gu, "?…");
  };
}

/** Words of a report that the analysis reads: never the name of a course. */
const OWN_WORDS = new Set([
  "ev",
  "sm",
  // Kinds of events (collector.ts).
  "doc",
  "mark",
  "media",
  "first-frame",
  "player-error",
  // Names of events (analysis.ts).
  "pause",
  "play",
  "shaka-load",
  "load-retry",
  "decode-recovery",
  "auto-quality-step-down",
  "watchdog",
  "standby-prepare",
  // Steps of "decode-recovery".
  "back-up",
  "error-screen",
]);

/**
 * A page's report, read and cleaned. Cleaned text by text, each with its
 * field's name (a token is known by it): a course named "true" or "media"
 * would otherwise change the report itself, and its readings be lost.
 */
export function readReport(message: string, scrub: Scrub): unknown {
  const entry = (key: string, value: unknown): [string, unknown] => {
    const own = typeof value !== "string" || OWN_WORDS.has(value);
    const [cleaned] = Object.entries(
      JSON.parse(
        scrub(JSON.stringify({ [key]: own ? 0 : scrub(value) })),
      ) as object,
    );
    if (!own) return cleaned as [string, unknown];
    // A token that is no text; "hasToken: true" is none.
    const secret =
      /token/iu.test(key) && value !== null && typeof value !== "boolean";
    return [(cleaned as [string, unknown])[0], secret ? "…" : clean(value)];
  };
  const clean = (value: unknown): unknown => {
    if (typeof value === "string") {
      return OWN_WORDS.has(value)
        ? value
        : // Twice: plain, and as it stands inside JSON.
          (JSON.parse(scrub(JSON.stringify(scrub(value)))) as string);
    }
    if (Array.isArray(value)) return value.map(clean);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => entry(key, field)),
    );
  };
  return clean(JSON.parse(message));
}

const short = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 8);

/**
 * A request as the recording keeps it: the host and the folders of a lesson
 * file are replaced by a short hash (the same file still reads the same, so
 * a refusal can be matched with its later retry), a page by its name.
 */
export function storable(
  request: ClassifiedRequest,
  scrub: Scrub,
): ClassifiedRequest {
  const cut = request.path.lastIndexOf("/");
  return {
    ...request,
    host: short(request.host),
    path:
      request.kind === "document"
        ? scrub(request.path)
        : `${short(request.path.slice(0, cut))}${request.path.slice(cut)}`,
  };
}
