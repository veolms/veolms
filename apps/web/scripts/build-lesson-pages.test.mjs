import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addTokens,
  applyCriticalCss,
  createTokens,
  inlineCriticalCss,
  pickCriticalCss,
  readPage,
} from "./inline-critical-css.mjs";
import {
  courseLessonPaths,
  lessonWorkerCount,
  readLessonScope,
  renderConcurrencyShares,
  splitIntoShards,
} from "./lesson-page-plan.mjs";

const all = readLessonScope([]);

test("shards keep every item once, in order, at near-equal length", () => {
  const items = Array.from({ length: 11 }, (_, index) => index);
  const shards = splitIntoShards(items, 3);
  assert.deepEqual(shards.flat(), items);
  assert.deepEqual(
    shards.map((shard) => shard.length),
    [3, 4, 4],
  );
});

test("there are never more shards than items, and none for no items", () => {
  assert.equal(splitIntoShards(["a"], 4).length, 1);
  assert.deepEqual(splitIntoShards([], 2), []);
});

test("two processes by default, one on a one-core machine", () => {
  assert.equal(lessonWorkerCount(undefined, 8), 2);
  assert.equal(lessonWorkerCount("", 1), 1);
  assert.equal(lessonWorkerCount("4", 2), 4);
  for (const value of ["0", "-1", "1.5", "two"]) {
    assert.throws(() => lessonWorkerCount(value, 2), /VEO_LESSON_WORKERS/u);
  }
});

test("the render concurrency is the total over the processes", () => {
  assert.deepEqual(renderConcurrencyShares(2, "6"), [3, 3]);
  assert.deepEqual(renderConcurrencyShares(2, "5"), [3, 2]);
  assert.deepEqual(renderConcurrencyShares(4, "6"), [2, 2, 1, 1]);
  assert.deepEqual(renderConcurrencyShares(1, "6"), [6]);
  // More processes than pages at once: one each, as none can do nothing.
  assert.deepEqual(renderConcurrencyShares(3, "2"), [1, 1, 1]);
  for (const unset of [undefined, "", "0"]) {
    assert.deepEqual(renderConcurrencyShares(2, unset), [1, 1]);
  }
});

test("a course's paths follow the build's flags", () => {
  assert.deepEqual(courseLessonPaths("js", 2, all), [
    "/learn/js",
    "/learn/js/lecture-1",
    "/learn/js/lecture-2",
  ]);
  assert.equal(
    courseLessonPaths("js", 40, readLessonScope(["--first-section"])).length,
    6,
  );
  assert.equal(
    courseLessonPaths("js", 40, readLessonScope(["--lessons=js:20"])).length,
    21,
  );
  assert.deepEqual(
    courseLessonPaths("js", 40, readLessonScope(["--no-lessons"])),
    [],
  );
});

test("a published curriculum without lessons still has its course address", () => {
  assert.deepEqual(courseLessonPaths("new", 0, all), ["/learn/new"]);
  assert.deepEqual(courseLessonPaths("draft", null, all), []);
});

const CSS = `@layer base { html { margin: 0 } }
.one { color: red }
.two { color: blue }
.three { color: green }
.unused { color: black }
#only { top: 0 }
[data-x] { left: 0 }`;

const page = (body) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"/><link rel="stylesheet" href="/assets/styles-abc.css"/></head><body>${body}<script>window.__reactRouterContext = {};</script></body></html>`;

/** Lesson pages that each use a name the others do not. */
const PAGES = [
  page('<div class="one">1</div>'),
  page('<div class="two" id="only">2</div>'),
  page('<div class="three" data-x="">3</div>'),
];

test("pages shared between processes come out as from one process", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "veo-lesson-pages-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "assets"));
  await writeFile(path.join(root, "assets", "styles-abc.css"), CSS);
  const files = [];
  for (const [index, html] of PAGES.entries()) {
    const folder = path.join(root, "learn", "js", `lecture-${index + 1}`);
    await mkdir(folder, { recursive: true });
    files.push(path.join(folder, "index.html"));
    await writeFile(files.at(-1), html);
  }
  t.mock.method(console, "log", () => {});
  await inlineCriticalCss(root);
  const expected = await Promise.all(
    files.map((file) => readFile(file, "utf8")),
  );

  // As the worker processes do it: each its own names, then their union.
  const tokens = createTokens();
  const plans = [];
  for (const shard of splitIntoShards(PAGES, 2)) {
    const own = createTokens();
    for (const html of shard) {
      const read = readPage(html);
      addTokens(own, read.tokens);
      plans.push(read.plan);
    }
    addTokens(tokens, own);
  }
  const href = "/assets/styles-abc.css";
  const critical = new Map([
    [href, await pickCriticalCss(root, href, new Map(), tokens)],
  ]);
  const actual = PAGES.map((html, index) =>
    applyCriticalCss(html, plans[index], critical),
  );

  assert.deepEqual(actual, expected);
  assert.match(actual[0], /\.three/u, "another page's rule is in the union");
  assert.doesNotMatch(actual[0], /\.unused/u);
});

test("a page processed before is left alone", () => {
  const plain = readPage(PAGES[0]);
  const done = applyCriticalCss(
    PAGES[0],
    plain.plan,
    new Map([["/assets/styles-abc.css", { css: ".one{}" }]]),
  );
  assert.equal(readPage(done).plan, null);
});
