/**
 * What a learner answered is theirs and is counted: a quiz whose own attempt
 * list does not load starts no new try, a quiz handed in without a connection
 * waits for the newest answers, and code typed on a shared computer is not
 * handed to the next learner, nor kept as theirs when they sign in beside it,
 * nor lost when its account is not known.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import {
  expect,
  lessonInList,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

async function oneChoiceQuiz(academy: Academy, label: string) {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner(label);
  await academy.giveCourse(learner, course);
  await academy.createQuiz(course, 2, {
    maxAttempts: 2,
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which keyword declares a constant?",
        points: 1,
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
        ],
      },
    ],
  });
  return course;
}

async function openQuiz(page: Page, course: TestCourse) {
  await openLesson(page, course, 2);
  await lessonInList(page, 2).hover();
  await page.getByRole("button", { name: /^Quiz for lecture 2: /u }).click();
}

const pick = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).click();
async function submit(page: Page) {
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Submit your answers?" })
    .getByRole("button", { name: "Submit quiz" })
    .click();
}
const result = (page: Page) =>
  page.getByRole("heading", { name: /You need|You passed/u });

test("a quiz whose own attempts did not load starts no new try", async ({
  page,
  academy,
}) => {
  const course = await oneChoiceQuiz(academy, "attemptlist");
  await openQuiz(page, course);
  await pick(page, "var");
  await submit(page);
  await expect(result(page)).toBeVisible();

  const starts: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/quiz-assignments\/[^/]+\/attempts$/u.test(request.url())
    )
      starts.push(request.url());
  });
  const ownList = /\/v1\/me\/quizzes(?:\?|$)/u;
  await page.route(ownList, (route) => route.abort("failed"));
  await openQuiz(page, course);
  await expect(page.getByText("We couldn’t load this quiz")).toBeVisible({
    timeout: 30_000,
  });
  expect(starts).toEqual([]);

  await page.unroute(ownList);
  await page.getByRole("button", { name: "Try again" }).click();
  // The first try is there again, and the second waits for the learner.
  await expect(
    page.getByRole("button", { name: "Start attempt 2" }),
  ).toBeVisible();
  expect(starts).toEqual([]);
});

test("a quiz handed in without a connection keeps the newest answer", async ({
  page,
  context,
  academy,
}) => {
  const course = await oneChoiceQuiz(academy, "offlinesubmit");
  await openQuiz(page, course);
  const saved = page.waitForResponse(
    (reply) =>
      reply.request().method() === "PUT" &&
      /\/quiz-attempts\/[^/]+\/answers/u.test(reply.url()),
  );
  await pick(page, "var");
  await saved;

  await context.setOffline(true);
  await pick(page, "const");
  await submit(page);
  await expect(
    page.getByText(
      "We couldn't save your answers. Check your connection and try again.",
    ),
  ).toBeVisible();
  await expect(result(page)).toHaveCount(0);

  await context.setOffline(false);
  await submit(page);
  await expect(
    page.getByRole("heading", { name: /You passed/u }),
  ).toBeVisible();
});

test("a quiz stays open when the connection drops while the page gets other parts ready", async ({
  page,
  academy,
}) => {
  const course = await oneChoiceQuiz(academy, "dropsearly");
  // The profile menu's files are fetched ahead of need.
  const menuFiles = /\/ProfileMenu[.-]/u;
  await page.route(menuFiles, (route) => route.abort("internetdisconnected"));
  const dropped = page.waitForEvent("requestfailed", (request) =>
    menuFiles.test(request.url()),
  );
  await openQuiz(page, course);
  await dropped;
  await pick(page, "const");

  // Back online, the menu opens as ever.
  await page.unroute(menuFiles);
  await page.getByRole("button", { name: /Open profile menu/u }).click();
  await expect(page.getByRole("menuitem", { name: "Logout" })).toBeVisible();
});

/** All code this browser keeps for coding labs. */
const keptCode = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("veolms:coding-draft:"))
      .map((key) => localStorage.getItem(key))
      .join("\n"),
  );

/** A coding lab on a course's first lesson, and how its page is opened. */
async function doubleItLab(page: Page, academy: Academy) {
  const course = await academy.createCourse({ pricing: "free" });
  const response = await fetch(`${CONTROL_URL}/note-labs`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      title: "Double it",
      statement: "Write `double(n)`. It returns n times two.",
      starter: "function double(n) {\n  return 1;\n}\n",
      answer: "function double(n) {\n  return n * 2;\n}\n",
      entry: { file: "index.js", name: "double" },
    }),
  });
  if (!response.ok) throw new Error(`Lab setup: ${await response.text()}`);

  const code = page.getByRole("textbox", { name: "Code editor, index.js" });
  const openLab = async () => {
    await openLesson(page, course, 1);
    await lessonInList(page, 1).hover();
    await page
      .getByRole("button", { name: "More for Lesson 1", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Coding practice" }).click();
    await expect(code).toBeVisible({ timeout: 90_000 });
  };
  const { assignmentId } = (await response.json()) as { assignmentId: string };
  return { course, code, openLab, assignmentId };
}

test("code typed on a shared computer is not shown to the next learner", async ({
  page,
  context,
  academy,
}) => {
  // The lab's code editor is built on first use by the dev server.
  test.setTimeout(300_000);
  const { course, code, openLab } = await doubleItLab(page, academy);

  const first = await academy.signedInLearner("labfirst");
  await academy.giveCourse(first, course);
  await openLab();
  const kept = page.waitForResponse(
    (reply) =>
      reply.request().method() === "PUT" && /\/draft$/u.test(reply.url()),
  );
  await code.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("// written by the first learner\n");
  await kept;

  await context.clearCookies();
  const second = await academy.signedInLearner("labsecond");
  await academy.giveCourse(second, course);
  await openLab();
  await expect(code).toContainText("return 1;");
  await expect(code).not.toContainText("written by the first learner");

  // The first learner finds their own code again.
  await context.clearCookies();
  await academy.signInAs(first);
  await openLab();
  await expect(code).toContainText("written by the first learner");
});

test("code kept before drafts had an account is shown, and stays until it is kept again", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, code, openLab, assignmentId } = await doubleItLab(
    page,
    academy,
  );
  const learner = await academy.signedInLearner("labolder");
  await academy.giveCourse(learner, course);
  await openLab();
  const saved = page.waitForResponse(
    (reply) =>
      reply.request().method() === "PUT" && /\/draft$/u.test(reply.url()),
  );
  await code.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("// saved on the server\n");
  const { data } = (await (await saved).json()) as {
    data: { savedAt: string };
  };

  // As an older version left it: no account, and newer words than the
  // server's, typed without a connection.
  const oldKey = `veolms:coding-draft:${assignmentId}`;
  await page.goto("/");
  await page.evaluate(
    ({ oldKey, assignmentId, serverAt }) => {
      const index = "veolms:coding-drafts";
      const own = Object.keys(localStorage).find(
        (key) =>
          key.startsWith("veolms:coding-draft:") &&
          key !== oldKey &&
          key.endsWith(`:${assignmentId}`),
      )!;
      const draft = JSON.parse(localStorage.getItem(own)!);
      draft.files[0].content = "// typed on the train\n";
      const text = JSON.stringify({ ...draft, serverAt });
      localStorage.removeItem(own);
      localStorage.setItem(oldKey, text);
      localStorage.setItem(
        index,
        JSON.stringify([{ id: assignmentId, size: text.length }]),
      );
    },
    { oldKey, assignmentId, serverAt: Date.parse(data.savedAt) },
  );
  const oldCopy = () =>
    page.evaluate((key) => localStorage.getItem(key), oldKey);

  // Shown, but nobody's word that it is theirs: the server is not told until
  // the learner goes on with it.
  const sent: string[] = [];
  await page.route(/\/coding-assignments\/[^/]+\/draft$/u, (route) => {
    if (route.request().method() === "GET") return route.fallback();
    sent.push(route.request().method());
    return route.abort();
  });
  await openLab();
  await expect(code).toContainText("typed on the train");
  // Longer than the save to the server waits (4 seconds), by the page's own
  // timers: a slow page is late with both.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 6_000)));
  expect(sent).toEqual([]);
  expect(await oldCopy()).toContain("typed on the train");

  // The device has no room for the new copy: the old one is still there.
  await page.addInitScript((id) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith("veolms:coding-draft:") && key.endsWith(`:${id}`))
        if (key !== `veolms:coding-draft:${id}`)
          throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
  }, assignmentId);
  await openLab();
  await expect(code).toContainText("typed on the train");
  await code.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("// one more line\n");
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(await oldCopy()).toContain("typed on the train");
  await openLab();
  await expect(code).toContainText("typed on the train");
});

test("code on screen is not kept once another account signed in beside it", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, code, openLab } = await doubleItLab(page, academy);
  const next = await academy.createLearner("labbeside");
  await academy.giveCourse(next, course);
  const first = await academy.signedInLearner("labopen");
  await academy.giveCourse(first, course);
  await openLab();
  const saved = page.waitForResponse(
    (reply) =>
      reply.request().method() === "PUT" && /\/draft$/u.test(reply.url()),
  );
  await code.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("// by the first learner\n");
  await expect.poll(() => keptCode(page)).toContain("by the first learner");
  await saved;

  // The next learner signs in in another tab; this one is told.
  await context.clearCookies();
  await academy.signInAs(next);
  const account = page.waitForResponse((reply) =>
    /\/v1\/auth\/me(?:\?|$)/u.test(reply.url()),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new StorageEvent("storage", { key: null })),
  );
  await account;
  await expect(code).toContainText("by the first learner");

  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && /\/draft$/u.test(request.url()))
      sent.push(request.url());
  });
  await code.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("// by the next learner\n");
  await expect(code).toContainText("by the next learner");
  // Longer than the save to the server waits (4 seconds).
  await page.evaluate(() => new Promise((done) => setTimeout(done, 6_000)));
  expect(sent).toEqual([]);
  expect(await keptCode(page)).not.toContain("by the next learner");
});
