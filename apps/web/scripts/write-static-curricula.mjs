import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { freshStaticBuildUrl } from "./static-build-fresh-url.mjs";

/**
 * Writes the whole public curriculum of every course the build prerendered
 * a page for, as `static/courses/<slug>/curriculum.json` in the client
 * build. A course page carries its first sections only; the rest is read
 * from this file, served with the site's own pages rather than by the API
 * (see `apps/web/src/courses/staticCurriculum.ts`).
 *
 * A course whose curriculum cannot be read fails the build, as a page that
 * cannot be prerendered does: a site is deployed whole or not at all.
 *
 * `onlySlugs`: just these courses (a refresh of some courses' pages, see
 * refresh-course-static-pages.mjs).
 */
export async function writeStaticCurricula(
  clientBuildDirectory,
  configuredApiUrl = process.env.STATIC_BUILD_API_URL,
  { onlySlugs } = {},
) {
  const coursesDirectory = path.join(clientBuildDirectory, "courses");
  const slugs = [];
  for (const entry of await readdir(coursesDirectory, {
    withFileTypes: true,
  }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const overviewPage = path.join(
      coursesDirectory,
      entry.name,
      "overview",
      "index.html",
    );
    if (onlySlugs && !onlySlugs.includes(decodeURIComponent(entry.name))) {
      continue;
    }
    if (await stat(overviewPage).catch(() => null)) slugs.push(entry.name);
  }

  const apiBaseUrl = getStaticApiBaseUrl(configuredApiUrl);
  for (const directoryName of slugs) {
    const slug = decodeURIComponent(directoryName);
    const curriculum = await fetchCurriculum(apiBaseUrl, slug);
    const target = path.join(
      clientBuildDirectory,
      "static",
      "courses",
      directoryName,
      "curriculum.json",
    );
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(curriculum));
    await writeLessonLinks(
      path.join(coursesDirectory, directoryName, "overview", "index.html"),
      slug,
      curriculum,
    );
    console.log(
      `Static curriculum: ${slug} (${curriculum.sections.length} sections, version ${curriculum.version})`,
    );
  }
  return slugs.length;
}

const LESSON_LINKS_PATTERN =
  /<noscript data-lesson-links>[\s\S]*?<\/noscript>/u;
const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"]/gu,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character],
  );

/**
 * Puts a link to every lesson in the course page's HTML, in a `noscript`
 * after the app's own markup: the page carries only its first sections'
 * lessons, so a crawler that does not run scripts would otherwise find no
 * address for the rest. A browser that runs scripts ignores it, so it is
 * not a second list in the page. Lesson N is `lecture-N`, counting through
 * the sections in their order, as the course page numbers them
 * (`adaptCourseOverviewResponse`).
 */
async function writeLessonLinks(overviewPage, slug, curriculum) {
  const html = await readFile(overviewPage, "utf8");
  const end = html.lastIndexOf("</body>");
  if (end === -1) return;
  const inOrder = (list = []) =>
    [...list].sort((first, second) => first.position - second.position);
  const items = inOrder(curriculum.sections)
    .flatMap((section) => inOrder(section.lessons))
    .map((lesson, index) => {
      const number = index + 1;
      const href = `/learn/${encodeURIComponent(slug)}/lecture-${number}`;
      const title = escapeHtml(lesson.title || `Lesson ${number}`);
      return `<li><a href="${href}">${title}</a></li>`;
    });
  const links = items.length
    ? `<noscript data-lesson-links><nav aria-label="Lessons"><ul>${items.join("")}</ul></nav></noscript>`
    : "";
  const page = html.replace(LESSON_LINKS_PATTERN, "");
  const at = page.lastIndexOf("</body>");
  await writeFile(overviewPage, page.slice(0, at) + links + page.slice(at));
}

function getStaticApiBaseUrl(configuredApiUrl) {
  const configured = configuredApiUrl || "http://127.0.0.1:4000/v1";
  const normalized = configured
    .replace(/\/+$/u, "")
    .replace(/\/api\/v1$/u, "/v1");
  return normalized.endsWith("/v1") ? normalized : `${normalized}/v1`;
}

async function fetchCurriculum(apiBaseUrl, slug) {
  const url = `${apiBaseUrl}/courses/${encodeURIComponent(slug)}/curriculum`;
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(freshStaticBuildUrl(url), {
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      const body = await response.json();
      const curriculum =
        body && typeof body === "object" && "data" in body ? body.data : body;
      if (
        !curriculum ||
        typeof curriculum.version !== "string" ||
        !Array.isArray(curriculum.sections)
      ) {
        throw new Error("not a course curriculum");
      }
      return curriculum;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
    }
  }
  throw new Error(
    `Could not read the public curriculum of ${slug} (${url}): ${
      lastError instanceof Error ? lastError.message : lastError
    }`,
  );
}
