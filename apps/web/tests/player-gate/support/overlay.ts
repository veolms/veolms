/**
 * Build overlay: test a build that is not released yet on the real site.
 *
 * Locked lessons only play on the real site's address (the licence server
 * and the media host answer that address only). So with
 * PLAYER_GATE_BUILD_DIR set, the gate still opens the real site, and
 * answers the site's own pages and files from a local `build/client` folder
 * instead. The API, the media host and every other address are not touched.
 *
 * Which file answers which path follows the two places that serve the
 * build for real:
 *   apps/web/cloudflare/spa-fallback-worker.js (with wrangler.jsonc:
 *   html_handling "auto-trailing-slash", no built-in not-found page), and
 *   apps/web/scripts/serve-performance-build.mjs.
 *
 * Not copied from them: the response headers of the build's `_headers`
 * file, redirects, and short links.
 */
import fs from "node:fs";
import path from "node:path";

import type { BrowserContext } from "@playwright/test";

export type OverlayAnswer =
  { kind: "file"; file: string } | { kind: "not-found" } | { kind: "network" };

/** The route-neutral page the build writes for paths without their own. */
const SPA_SHELL = "__spa-fallback.html";
const HOME = "index.html";

/**
 * What answers a GET for `pathname` on the site's own address.
 * `isFile(relative)`: the build folder has that file. Pure, for the tests.
 */
export function overlayAnswer(
  pathname: string,
  isPageLoad: boolean,
  isFile: (relative: string) => boolean,
): OverlayAnswer {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { kind: "network" };
  }
  const parts = decoded.split("/").filter(Boolean);
  // Never a path that climbs out of the folder.
  if (parts.some((part) => part === ".." || part.includes("\\"))) {
    return { kind: "network" };
  }
  const relative = parts.join("/");
  const candidates = relative === "" ? [HOME] : [relative];
  if (isPageLoad && relative !== "") {
    // "auto-trailing-slash": /about is about.html or about/index.html.
    candidates.push(`${relative}.html`, `${relative}/${HOME}`);
  }
  for (const candidate of candidates) {
    if (isFile(candidate)) return { kind: "file", file: candidate };
  }

  // No file of the build has this path.
  // A missing build file is a real 404 on the site too. Letting it through
  // would fetch the LIVE site's file and mix two builds in one page.
  if (decoded.startsWith("/assets/")) return { kind: "not-found" };
  if (!isPageLoad) return { kind: "network" };
  // A page without a prerendered file gets the neutral shell; a file-like
  // address opened as a page gets the home document, as on the site.
  const fileLike = /\.[A-Za-z0-9]{1,8}$/u.test(decoded);
  for (const fallback of fileLike ? [HOME] : [SPA_SHELL, HOME]) {
    if (isFile(fallback)) return { kind: "file", file: fallback };
  }
  return { kind: "network" };
}

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

export const contentTypeOf = (file: string): string =>
  CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";

export interface OverlayReport {
  buildDirectory: string;
  /** Every player library file in the build folder. */
  shakaChunks: string[];
  pagesServed: number;
  filesServed: number;
  /** Build files the page asked for that the folder does not have. */
  missing: string[];
}

/**
 * Why an overlay run is not a run of the build, or null: the page asked for
 * build files the folder does not have, or the player library it loaded is
 * not the folder's.
 */
export function overlayProblem(
  report: OverlayReport,
  libraryFile: string | null,
): string | null {
  if (report.missing.length) {
    return `the build folder does not have ${report.missing.length} file(s) the page asked for, first ${report.missing[0]}`;
  }
  return libraryFile !== null && report.shakaChunks.includes(libraryFile)
    ? null
    : "the player library the page loaded is not the build folder's";
}

/** Player library files of a build folder (there can be older ones too). */
export function shakaChunksOf(buildDirectory: string): string[] {
  try {
    return fs
      .readdirSync(path.join(buildDirectory, "assets"))
      .filter((name) => /^shaka-player[^/]*\.js$/u.test(name))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Answers the site's own GET requests from the build folder. Requests to
 * any other address are never looked at.
 */
export async function overlayBuild(
  context: BrowserContext,
  siteOrigin: string,
  buildDirectory: string,
): Promise<OverlayReport> {
  const report: OverlayReport = {
    buildDirectory,
    shakaChunks: shakaChunksOf(buildDirectory),
    pagesServed: 0,
    filesServed: 0,
    missing: [],
  };
  const isFile = (relative: string) => {
    try {
      return fs.statSync(path.join(buildDirectory, relative)).isFile();
    } catch {
      return false;
    }
  };
  await context.route(
    (url) => url.origin === siteOrigin,
    async (route) => {
      const request = route.request();
      if (request.method() !== "GET") return route.continue();
      const isPageLoad =
        request.isNavigationRequest() && request.resourceType() === "document";
      const pathname = new URL(request.url()).pathname;
      const answer = overlayAnswer(pathname, isPageLoad, isFile);
      if (answer.kind === "network") return route.continue();
      if (answer.kind === "not-found") {
        if (report.missing.length < 50) report.missing.push(pathname);
        return route.fulfill({
          status: 404,
          contentType: "text/plain; charset=utf-8",
          body: "Not found",
        });
      }
      if (isPageLoad) report.pagesServed += 1;
      else report.filesServed += 1;
      return route.fulfill({
        status: 200,
        path: path.join(buildDirectory, answer.file),
        contentType: contentTypeOf(answer.file),
        headers: { "cache-control": "no-store" },
      });
    },
  );
  return report;
}
