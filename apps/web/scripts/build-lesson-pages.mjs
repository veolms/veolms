// Renders the lesson pages (`/learn/<course>` and every lesson) of a build
// made without them, from that build's own server bundle, in several
// processes at once, and gives them what the other pages of the build got.
//
//   node scripts/build-performance.mjs --lessons-later
//   node scripts/build-lesson-pages.mjs [--first-section] [--lessons=<course>:<count>,...]
//
// A full build (build-performance.mjs) does the same as its last step.
// VEO_LESSON_WORKERS: processes (default 2, or 1 on a one-core machine).
// VEO_PRERENDER_CONCURRENCY: pages rendered at once by all processes together,
//   shared out between them (at least 1 each; default 1 each).
// STATIC_BUILD_API_URL: the public API, the one the build was made with.
//
// Every lesson page is given the critical CSS of everything any of them uses
// (inline-critical-css.mjs), so this runs in two turns: the processes render
// and note the names their pages use; the parent puts the names together and
// picks the CSS once; the processes write it into their pages. A page is read
// in full once.
//
// The pages are written beside the build and moved in when all of them are
// done: a build never holds some of them.

import { fork } from "node:child_process";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  alignPageStylesheets,
  readStylesheetAlignment,
} from "./align-route-stylesheets.mjs";
import { loadBuildEnvironment } from "./build-environment.mjs";
import { runOldSafariCheck } from "./check-old-safari-syntax.mjs";
import {
  addTokens,
  applyCriticalCss,
  createTokens,
  isLessonPage,
  PageError,
  pickCriticalCss,
  readPage,
  summarizeCriticalCss,
} from "./inline-critical-css.mjs";
import {
  courseLessonPaths,
  FIRST_SECTION_FLAG,
  lessonWorkerCount,
  NO_LESSONS_FLAG,
  ONLY_LESSONS_PREFIX,
  readLessonScope,
  renderConcurrencyShares,
  splitIntoShards,
} from "./lesson-page-plan.mjs";
import { markStartScripts, pageImports } from "./mark-start-scripts.mjs";
import {
  apiBaseUrl,
  fetchLessonCount,
  fetchPublishedCourses,
  loadPageHandler,
  pageFiles,
  renderStaticPage,
  validateSlug,
} from "./static-page-render.mjs";
import { writeAppPaths } from "./write-app-paths.mjs";
import { writeEarlyHints } from "./write-early-hints.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const defaultBuildDirectory = path.resolve(
  path.dirname(scriptPath),
  "../build",
);
const WORKER_ARGUMENT = "--lesson-worker";
/** A render this slow is stuck; React Router's prerender gives up at 10 s. */
const RENDER_TIMEOUT_MS = 60_000;

/** The lesson pages of every published course the scope takes in. */
export async function findLessonPaths({ scope, only }, apiUrl) {
  if (scope === "none") return [];
  const base = apiBaseUrl(apiUrl || "http://127.0.0.1:4000/v1");
  const paths = [];
  const courses = await fetchPublishedCourses(base);
  for (const slug of new Set(courses.map((course) => course.slug))) {
    if (only.size > 0 && !only.has(slug)) continue;
    validateSlug(slug);
    const count = await fetchLessonCount(base, slug);
    paths.push(...courseLessonPaths(slug, count, { scope, only }));
  }
  return paths;
}

// ---------------------------------------------------------------------------
// The parent

/** A child process and the answers it sends, one for each message. */
function startWorker(environment) {
  const child = fork(scriptPath, [WORKER_ARGUMENT], {
    env: {
      ...environment,
      // As in the build: React's production renderer.
      NODE_ENV: environment.NODE_ENV || "production",
    },
    serialization: "advanced",
    stdio: "inherit",
  });
  let waiting;
  let failure;
  const fail = (error) => {
    failure ??= error;
    waiting?.reject(failure);
    waiting = undefined;
  };
  child.on("message", (message) => {
    if (message.type === "failed") return fail(new Error(message.message));
    waiting?.resolve(message);
    waiting = undefined;
  });
  child.on("error", fail);
  child.on("exit", (code, signal) =>
    fail(
      new Error(
        `A lesson page process stopped (${signal ?? `exit code ${code}`}).`,
      ),
    ),
  );
  return {
    ask(message) {
      return new Promise((resolve, reject) => {
        if (failure) return reject(failure);
        waiting = { resolve, reject };
        child.send(message, (error) => error && fail(error));
      });
    },
    stop() {
      child.kill();
    },
  };
}

/** Moves a folder, again if a virus scanner still holds a file in it. */
async function moveDirectory(from, to) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt >= 5 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
}

const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

/**
 * Writes the lesson pages into `build/client`, replacing any there, and
 * brings the files that depend on them up to date. Any page that cannot be
 * rendered or processed fails the whole step and leaves the build as it was.
 */
export async function buildLessonPages({
  scope,
  only,
  buildDirectory = defaultBuildDirectory,
  environment = process.env,
}) {
  const clientDirectory = path.join(buildDirectory, "client");
  await stat(path.join(buildDirectory, "server", "index.js")).catch(() => {
    throw new Error(
      `No server bundle under ${buildDirectory}: run build-performance.mjs --lessons-later first.`,
    );
  });
  const paths = await findLessonPaths(
    { scope, only },
    environment.STATIC_BUILD_API_URL,
  );
  if (paths.length === 0) {
    console.log("Lesson pages: none to build.");
    return;
  }

  const stagingDirectory = path.join(buildDirectory, ".lesson-pages");
  await rm(stagingDirectory, { recursive: true, force: true });
  const alignment = await readStylesheetAlignment(clientDirectory);
  const shards = splitIntoShards(
    paths,
    lessonWorkerCount(environment.VEO_LESSON_WORKERS),
  );
  const workers = shards.map(() => startWorker(environment));
  const concurrency = renderConcurrencyShares(
    workers.length,
    environment.VEO_PRERENDER_CONCURRENCY,
  );
  console.log(
    `Lesson pages: ${paths.length} pages in ${workers.length} processes, ${concurrency.join(" + ")} rendered at once.`,
  );
  const imports = new Set();
  try {
    let started = Date.now();
    const collected = await Promise.all(
      workers.map((worker, index) =>
        worker.ask({
          type: "render",
          paths: shards[index],
          concurrency: concurrency[index],
          clientDirectory,
          stagingDirectory,
          alignment,
        }),
      ),
    );
    console.log(`Lesson pages: rendered in ${seconds(started)}.`);

    started = Date.now();
    const tokens = createTokens();
    const hrefs = new Set();
    for (const result of collected) {
      addTokens(tokens, result.tokens);
      result.hrefs.forEach((href) => hrefs.add(href));
      result.imports.forEach((name) => imports.add(name));
    }
    const stylesheets = new Map();
    const critical = new Map();
    for (const href of hrefs) {
      critical.set(
        href,
        await pickCriticalCss(clientDirectory, href, stylesheets, tokens),
      );
    }
    console.log(`Lesson pages: CSS picked in ${seconds(started)}.`);

    started = Date.now();
    const applied = await Promise.all(
      workers.map((worker) => worker.ask({ type: "apply", critical })),
    );
    const pages = applied.reduce((sum, result) => sum + result.pages, 0);
    const inlined = applied.reduce(
      (sum, result) => sum + result.inlinedBytes,
      0,
    );
    console.log(
      `Lesson pages: CSS written into ${pages} lesson pages in ${seconds(started)}${pages ? ` (${(inlined / pages / 1024).toFixed(1)} KB each)` : ""}.`,
    );

    const target = path.join(clientDirectory, "learn");
    await rm(target, { recursive: true, force: true });
    await moveDirectory(path.join(stagingDirectory, "learn"), target);
  } finally {
    workers.forEach((worker) => worker.stop());
    await rm(stagingDirectory, { recursive: true, force: true });
  }

  // What the build writes from all of its pages.
  await writeAppPaths(clientDirectory);
  await markStartScripts(clientDirectory, { imports });
  await writeEarlyHints(clientDirectory);
}

/**
 * The scripts a lesson page imports, from one of each kind rendered and
 * thrown away: a build made without lesson pages marks them too, so the
 * later pass rewrites no script the first one deployed.
 */
export async function readLessonImports({
  scope,
  only,
  buildDirectory = defaultBuildDirectory,
  environment = process.env,
}) {
  const paths = await findLessonPaths(
    { scope, only },
    environment.STATIC_BUILD_API_URL,
  );
  const course = paths[0];
  if (!course) return [];
  const lesson = paths.find((pathname) =>
    isLessonPage(`${pathname.slice(1)}/index.html`),
  );
  const worker = startWorker(environment);
  try {
    const { imports } = await worker.ask({
      type: "probe",
      paths: lesson ? [course, lesson] : [course],
      buildDirectory,
    });
    return imports;
  } finally {
    worker.stop();
  }
}

// ---------------------------------------------------------------------------
// A child process

async function mapWithConcurrency(items, concurrency, operation) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        await operation(item);
      }
    }),
  );
}

async function renderInTime(handler, pathname) {
  let timer;
  try {
    return await Promise.race([
      renderStaticPage(handler, pathname),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${pathname} took too long to render.`)),
          RENDER_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function pageProblem(pathname, error) {
  if (!(error instanceof PageError)) return error;
  return new Error(
    `Critical CSS: cannot process ${pathname.slice(1)}/index.html: ${error.message}`,
    { cause: error },
  );
}

/** A lesson page worker's state between the two turns. */
function createWorker() {
  /** A lesson page's plan: offsets and a few strings, never the page. */
  const plans = [];
  let job;

  const writeAligned = (file, html) =>
    writeFile(
      file,
      (job.alignment && alignPageStylesheets(html, job.alignment)) ?? html,
    );

  async function render(message) {
    job = message;
    const { paths, concurrency, clientDirectory, stagingDirectory } = job;
    const { handler } = await loadPageHandler(
      path.dirname(clientDirectory),
      paths,
    );
    const tokens = createTokens();
    const hrefs = new Set();
    const imports = new Set();
    const stylesheets = new Map();
    await mapWithConcurrency(paths, concurrency, async (pathname) => {
      const { data, html } = await renderInTime(handler, pathname);
      const files = pageFiles(stagingDirectory, pathname);
      await mkdir(path.dirname(files.html), { recursive: true });
      await writeFile(files.data, data);
      pageImports(html).forEach((name) => imports.add(name));
      try {
        const page = readPage(html);
        if (!page.plan) throw new PageError("it was processed already");
        if (isLessonPage(`${pathname.slice(1)}/index.html`)) {
          addTokens(tokens, page.tokens);
          page.plan.links.forEach(({ href }) => hrefs.add(href));
          plans.push({ pathname, plan: page.plan });
          await writeFile(files.html, html);
          return;
        }
        // `/learn/<course>` is a page of its own, with its own CSS.
        const critical = new Map();
        for (const { href } of page.plan.links) {
          critical.set(
            href,
            await pickCriticalCss(
              clientDirectory,
              href,
              stylesheets,
              page.tokens,
            ),
          );
        }
        await writeAligned(
          files.html,
          applyCriticalCss(html, page.plan, critical),
        );
      } catch (error) {
        throw pageProblem(pathname, error);
      }
    });
    return { tokens, hrefs: [...hrefs], imports: [...imports] };
  }

  async function apply({ critical }) {
    let inlinedBytes = 0;
    for (const { pathname, plan } of plans) {
      const files = pageFiles(job.stagingDirectory, pathname);
      const html = await readFile(files.html, "utf8");
      try {
        await writeAligned(files.html, applyCriticalCss(html, plan, critical));
      } catch (error) {
        throw pageProblem(pathname, error);
      }
      inlinedBytes += summarizeCriticalCss(plan, critical).inlinedBytes;
    }
    return { pages: plans.length, inlinedBytes };
  }

  async function probe({ paths, buildDirectory }) {
    const { handler } = await loadPageHandler(buildDirectory, paths);
    const imports = new Set();
    for (const pathname of paths) {
      const { html } = await renderInTime(handler, pathname);
      pageImports(html).forEach((name) => imports.add(name));
    }
    return { imports: [...imports] };
  }

  return { render, apply, probe };
}

function runWorker() {
  const turns = createWorker();
  process.on("message", (message) => {
    turns[message.type](message).then(
      (result) => process.send(result),
      (error) => {
        console.error(error);
        process.send({
          type: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  });
  // The parent is gone, or done: the server bundle's timers would hold the
  // process open.
  process.on("disconnect", () => process.exit(0));
}

// ---------------------------------------------------------------------------

const USAGE = `Usage: node scripts/build-lesson-pages.mjs [${FIRST_SECTION_FLAG}] [${ONLY_LESSONS_PREFIX}<course>:<count>,...]`;

async function main(args) {
  const unknown = args.filter(
    (argument) =>
      argument !== FIRST_SECTION_FLAG &&
      argument !== NO_LESSONS_FLAG &&
      !argument.startsWith(ONLY_LESSONS_PREFIX),
  );
  if (unknown.length > 0) {
    throw new Error(`Unknown argument ${unknown.join(" ")}.\n${USAGE}`);
  }
  loadBuildEnvironment();
  const { scope, only } = readLessonScope(args);
  await buildLessonPages({ scope, only });
  await runOldSafariCheck(path.join(defaultBuildDirectory, "client"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  if (process.argv[2] === WORKER_ARGUMENT) {
    runWorker();
  } else {
    main(process.argv.slice(2)).catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
  }
}
