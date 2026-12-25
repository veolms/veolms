// Rendering a built site's pages from its own server bundle, outside React
// Router's prerender: shared by the lesson pages of a build
// (build-lesson-pages.mjs) and the refresh of a few courses' pages
// (refresh-course-static-pages.mjs).

import path from "node:path";
import { pathToFileURL } from "node:url";
import { freshStaticBuildUrl } from "./static-build-fresh-url.mjs";

const renderOrigin = "http://localhost";
/** As `CURRICULUM_LECTURE_COUNT_MAX` in src/learning/curriculumSize.ts. */
const LECTURE_COUNT_MAX = 1000;

export function apiBaseUrl() {
  const configured =
    process.env.STATIC_BUILD_API_URL ||
    process.env.VEO_PUBLIC_API_BASE_URL ||
    process.env.VITE_API_BASE_URL;
  if (!configured) {
    throw new Error("Set STATIC_BUILD_API_URL to the public API, with /v1.");
  }
  const normalized = configured
    .replace(/\/+$/u, "")
    .replace(/\/api\/v1$/u, "/v1");
  return normalized.endsWith("/v1") ? normalized : `${normalized}/v1`;
}

function unwrap(payload) {
  return payload &&
    typeof payload === "object" &&
    "success" in payload &&
    "data" in payload
    ? payload.data
    : payload;
}

export async function fetchJson(url) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // The API's current answer, not the CDN's copy of days before.
      const response = await fetch(freshStaticBuildUrl(url), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 404) return null;
      if (response.ok) return unwrap(await response.json());
      if (response.status < 500 || attempt >= 3) {
        throw new Error(`${url} answered ${response.status}.`);
      }
    } catch (error) {
      if (attempt >= 3) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
  }
}

/** Every course in the public catalogue, as the full build finds them. */
export async function fetchPublishedCourses(base) {
  const courses = [];
  let cursor;
  do {
    const url = new URL(`${base}/courses`);
    url.searchParams.set("limit", "60");
    if (cursor) url.searchParams.set("cursor", cursor);
    const page = await fetchJson(url);
    if (!page || !Array.isArray(page.courses)) {
      throw new Error("The public course catalogue response is invalid.");
    }
    courses.push(...page.courses);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return courses;
}

export async function fetchLessonCount(base, slug) {
  const curriculum = await fetchJson(
    `${base}/courses/${encodeURIComponent(slug)}/curriculum`,
  );
  // No published curriculum is not the same as an empty one.
  if (!curriculum) return null;
  const count = curriculum.sections.reduce(
    (total, section) => total + (section.lessons?.length ?? 0),
    0,
  );
  return Math.min(count, LECTURE_COUNT_MAX);
}

export function validateSlug(slug) {
  if (
    typeof slug !== "string" ||
    !/^[a-z0-9](?:[a-z0-9-]{0,158}[a-z0-9])?$/iu.test(slug)
  ) {
    throw new Error(`Invalid course slug: ${String(slug)}`);
  }
}

/** A file under build/client, never outside it. */
export function clientPath(clientDirectory, relativePath) {
  const result = path.resolve(clientDirectory, relativePath);
  const relative = path.relative(clientDirectory, result);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Refusing to write outside the static build: ${relative}`);
  }
  return result;
}

/** Where React Router's prerender writes a page and its data. */
export function pageFiles(clientDirectory, pathname) {
  const page = pathname === "/" ? "" : pathname.slice(1);
  return {
    html: clientPath(clientDirectory, path.join(page, "index.html")),
    data: clientPath(
      clientDirectory,
      pathname === "/" ? "_.data" : `${page}.data`,
    ),
  };
}

/**
 * The build's server bundle, answering for `paths` as well as the paths it
 * was built with: a new lesson or course is added to its list.
 */
export async function loadPageHandler(buildDirectory, paths) {
  // The server bundle reads its data only while building (see
  // loadAcademyStaticPageData), and React Router hands a page's data to its
  // HTML render only for build requests.
  process.env.VEO_REACT_ROUTER_BUILD = "true";
  process.env.IS_RR_BUILD_REQUEST = "yes";
  const [build, { createRequestHandler }] = await Promise.all([
    import(pathToFileURL(path.join(buildDirectory, "server", "index.js")).href),
    import("react-router"),
  ]);
  const builtPaths = [...build.prerender];
  for (const pathname of paths) {
    if (!build.prerender.includes(pathname)) build.prerender.push(pathname);
  }
  return { builtPaths, handler: createRequestHandler(build, "production") };
}

/** One page's HTML and data, as React Router's prerender asks for them. */
export async function renderStaticPage(handler, pathname) {
  const dataUrl = new URL(
    pathname === "/" ? "/_.data" : `${pathname}.data`,
    renderOrigin,
  );
  const dataResponse = await handler(new Request(dataUrl));
  if (dataResponse.status !== 200 && dataResponse.status !== 202) {
    throw new Error(`${pathname} data render failed (${dataResponse.status}).`);
  }
  const data = await dataResponse.text();
  const headers = new Headers();
  const encodedData = encodeURI(data);
  if (encodedData.length < 8 * 1024) {
    headers.set("X-React-Router-Prerender-Data", encodedData);
  }
  const htmlUrl = new URL(`${pathname}/`.replace(/\/\/+/gu, "/"), renderOrigin);
  const htmlResponse = await handler(new Request(htmlUrl, { headers }));
  const html = await htmlResponse.text();
  if (htmlResponse.status !== 200) {
    throw new Error(`${pathname} HTML render failed (${htmlResponse.status}).`);
  }
  if (!html.includes("window.__reactRouterContext =")) {
    throw new Error(`Rendered HTML for ${pathname} is missing router data.`);
  }
  return { data, html };
}
