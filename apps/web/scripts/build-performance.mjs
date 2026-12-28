import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alignRouteStylesheets } from "./align-route-stylesheets.mjs";
import { loadBuildEnvironment } from "./build-environment.mjs";
import { buildLessonPages, readLessonImports } from "./build-lesson-pages.mjs";
import { checkGroupHas } from "./check-group-has.mjs";
import { runOldSafariCheck } from "./check-old-safari-syntax.mjs";
import { checkShakaPatch } from "./check-shaka-patch.mjs";
import { inlineCriticalCss } from "./inline-critical-css.mjs";
import {
  FIRST_SECTION_FLAG,
  lessonWorkerCount,
  NO_LESSONS_FLAG,
  ONLY_LESSONS_PREFIX,
  readLessonScope,
} from "./lesson-page-plan.mjs";
import { markStartScripts } from "./mark-start-scripts.mjs";
import { writeLegacyStylesheets } from "./legacy-stylesheets.mjs";
import { writeAppPaths } from "./write-app-paths.mjs";
import { writeEarlyHints } from "./write-early-hints.mjs";
import { writeStaticCurricula } from "./write-static-curricula.mjs";

export { FIRST_SECTION_FLAG, NO_LESSONS_FLAG, ONLY_LESSONS_PREFIX };
/**
 * Everything but the lesson pages, which build-lesson-pages.mjs then adds: a
 * build that can be deployed sooner.
 */
export const LESSONS_LATER_FLAG = "--lessons-later";
export const LEARNING_PRERENDER_FLAGS = [
  FIRST_SECTION_FLAG,
  NO_LESSONS_FLAG,
  LESSONS_LATER_FLAG,
];
export const isLearningPrerenderArgument = (argument) =>
  LEARNING_PRERENDER_FLAGS.includes(argument) ||
  argument.startsWith(ONLY_LESSONS_PREFIX);

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const reactRouterCli = path.resolve(
  scriptDirectory,
  "../node_modules/@react-router/dev/bin.cjs",
);
const clientBuildDirectory = path.resolve(scriptDirectory, "../build/client");

loadBuildEnvironment();

export const runPerformanceBuild = async (
  args = process.argv.slice(2),
  environmentOverrides = {},
) => {
  const reactRouterArgs = args.filter(
    (argument) => !isLearningPrerenderArgument(argument),
  );
  const lessons = readLessonScope(args);
  const { scope, onlyLessons } = lessons;
  const lessonsLater = args.includes(LESSONS_LATER_FLAG);
  const environment = { ...process.env, ...environmentOverrides };
  // A mistyped number fails now, not after the build.
  lessonWorkerCount(environment.VEO_LESSON_WORKERS);

  console.log(
    `Learning prerender scope: ${scope}${onlyLessons ? ` (only ${onlyLessons})` : ""}${lessonsLater ? ", later" : ""}`,
  );

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [reactRouterCli, "build", ...reactRouterArgs],
      {
        env: {
          ...process.env,
          // React Router prerenders every page but the lessons, which are
          // rendered below, in several processes.
          VEO_LEARNING_PRERENDER_SCOPE: "none",
          VEO_LEARNING_PRERENDER_ONLY: "",
          VEO_REACT_ROUTER_BUILD: "true",
          ...environmentOverrides,
        },
        stdio: "inherit",
      },
    );

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) {
        reject(new Error(`React Router build stopped with ${signal}.`));
        return;
      }
      if (code !== 0) {
        resolve(code ?? 1);
        return;
      }
      // Prerendered pages paint from inline critical CSS instead of waiting
      // for the app's large stylesheets. A page that cannot be processed
      // fails the build rather than shipping half-rewritten.
      inlineCriticalCss(clientBuildDirectory)
        // A route stylesheet the browser knows by another name (see the
        // script): the page would be drawn twice.
        .then(() => alignRouteStylesheets(clientBuildDirectory))
        // No style rule that makes Chrome restyle the whole page.
        .then(() => checkGroupHas(clientBuildDirectory))
        // A copy of each stylesheet for browsers without CSS layers.
        .then(() => writeLegacyStylesheets(clientBuildDirectory))
        // Each course page's whole curriculum, beside the page.
        .then(() =>
          writeStaticCurricula(
            clientBuildDirectory,
            // The API the pages were just built from.
            environmentOverrides.STATIC_BUILD_API_URL ??
              process.env.STATIC_BUILD_API_URL,
          ),
        )
        // The app's own path segments, which short links may not take.
        .then(() => writeAppPaths(clientBuildDirectory))
        // The start compiled off the page thread in Chrome (see the script).
        .then(() => markStartScripts(clientBuildDirectory))
        // Link headers Cloudflare turns into 103 Early Hints (see the script).
        .then(() => writeEarlyHints(clientBuildDirectory))
        // The lesson pages, or, when they are built later, the scripts they
        // will import.
        .then(async () => {
          const options = { ...lessons, environment };
          if (!lessonsLater) return buildLessonPages(options);
          const imports = await readLessonImports(options);
          if (imports.length > 0) {
            await markStartScripts(clientBuildDirectory, { imports });
          }
        })
        // No script syntax that Safari before iOS 16.4 rejects (it would
        // fail every page that loads the file).
        .then(() => runOldSafariCheck(clientBuildDirectory))
        // The player library was built with our patch (see the script). Before
        // anything adds files of an earlier build, which may lack it.
        .then(async () =>
          console.log(await checkShakaPatch(clientBuildDirectory)),
        )
        .then(
          () => resolve(0),
          (error) => {
            console.error(error instanceof Error ? error.message : error);
            resolve(1);
          },
        );
    });
  });
};

const isDirectInvocation =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectInvocation) {
  process.exitCode = await runPerformanceBuild();
}
