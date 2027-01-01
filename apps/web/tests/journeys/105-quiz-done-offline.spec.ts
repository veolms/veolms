/**
 * The quizzes of a downloaded course can be taken without internet: opened,
 * answered and handed in, also when the app is closed before the internet is
 * back. The server grades them once, and says why when it will not.
 * The course's download itself is a plugin's: a stand-in tells the app that
 * lesson 1 is on this device, as the plugin does.
 */
import type { BrowserContext, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { PORTS } from "./support/ports";
import {
  expect,
  lessonInList,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

const INTERNET = new RegExp(
  `^http://127\\.0\\.0\\.1:${PORTS.api}/|/robots\\.txt\\?connection`,
);
const COPY = /\/v1\/quiz-assignments\/[^/]+\/copy$/u;
const WAITING = "Waiting for internet";

async function cutTheLine(context: BrowserContext) {
  await context.route(INTERNET, (route) => route.abort("connectionfailed"));
  return () => context.unroute(INTERNET);
}

async function downloadedCourse(
  page: Page,
  academy: Academy,
  quiz: { maxAttempts?: number; timeLimitSeconds?: number } = {},
) {
  const course = await academy.createCourse({ title: "Train journey" });
  const learner = await academy.signedInLearner("quiztrain");
  await academy.giveCourse(learner, course);
  const { assignmentId } = await academy.createQuiz(course, 1, {
    ...quiz,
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
  await openLesson(page, course, 1);
  const copied = page.waitForResponse((answer) => COPY.test(answer.url()));
  await tellDownloaded(page, course);
  await (await copied).finished();
  return { course, learner, assignmentId };
}

/** What the downloads plugin tells the app once lesson 1 is kept. */
async function tellDownloaded(page: Page, course: TestCourse) {
  await page.evaluate(
    async ({ id, slug, title, lessonId }) => {
      const url = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .find((name) => /\/web-core\/src\/contributions\.ts(\?|$)/u.test(name));
      if (!url) throw new Error("The page's web-core was not found");
      const webCore = (await import(/* @vite-ignore */ url)) as {
        registerOfflineLibrary(library: object): () => void;
      };
      const snapshot = {
        loaded: true,
        lessons: [
          {
            id: lessonId,
            courseSlug: slug,
            courseTitle: title,
            lessonId,
            lessonNumber: 1,
            lessonTitle: "Lesson 1",
            state: "ready",
            status: "28 days left",
            progress: 1,
            bytes: 1,
            quality: null,
            playable: true,
          },
        ],
      };
      webCore.registerOfflineLibrary({
        supported: true,
        subscribe: () => () => undefined,
        getSnapshot: () => snapshot,
        course: () => Promise.resolve({ course: { id, slug, title } }),
        coursePicture: () => Promise.resolve(null),
      });
    },
    {
      id: course.id,
      slug: course.slug,
      title: course.title,
      lessonId: course.lessons[0]!.id,
    },
  );
}

async function openQuiz(page: Page) {
  await lessonInList(page, 1).hover();
  await page.getByRole("button", { name: /^Quiz for lecture 1: /u }).click();
}
const option = (page: Page, name: string) =>
  page.getByRole("radio", { name, exact: true });
const pick = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).click();
async function submit(page: Page) {
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Submit your answers?" })
    .getByRole("button", { name: "Submit quiz" })
    .click();
}
const passed = (page: Page) =>
  page.getByRole("heading", { name: /You passed/u });

/** Asked beside the page, so also while the page has no internet. */
async function triesOnServer(page: Page, assignmentId: string) {
  const answer = await page.request.get(
    `${API}/me/quizzes/history?assignmentId=${assignmentId}`,
  );
  expect(answer.ok(), await answer.text()).toBe(true);
  const { data } = (await answer.json()) as {
    data: { status: string; passed: boolean }[];
  };
  return data.map(({ status, passed: ok }) => [status, ok]);
}

test("a quiz is opened, answered and handed in without internet, and graded once it is back", async ({
  page,
  context,
  academy,
}) => {
  const { assignmentId } = await downloadedCourse(page, academy);
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await pick(page, "const");
  await expect(option(page, "const")).toBeChecked();
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await submit(page);
  await expect(page.getByText(WAITING)).toBeVisible();
  await expect(passed(page)).toHaveCount(0);
  expect(await triesOnServer(page, assignmentId)).toEqual([]);

  await reconnect();
  await expect(passed(page)).toBeVisible({ timeout: 45_000 });
  expect(await triesOnServer(page, assignmentId)).toEqual([["graded", true]]);
});

test("a quiz handed in without internet is sent also after the app was closed, once", async ({
  page,
  context,
  academy,
}) => {
  const { course, assignmentId } = await downloadedCourse(page, academy);
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await pick(page, "const");
  await submit(page);
  await expect(page.getByText(WAITING)).toBeVisible();
  await page.close();
  await reconnect();

  // The first answer gets lost: the app cannot know it was graded.
  let lost = 0;
  await context.route(/\/offline-attempts$/u, async (route) => {
    if (lost > 0) return route.fallback();
    lost += 1;
    await route.fetch();
    return route.abort("connectionfailed");
  });
  const again = await context.newPage();
  await again.goto("/");
  await expect
    .poll(() => triesOnServer(again, assignmentId), { timeout: 45_000 })
    .toEqual([["graded", true]]);
  await openLesson(again, course, 1);
  await openQuiz(again);
  await expect(again.getByText("Best try")).toBeVisible();
  await expect(again.getByText(WAITING)).toHaveCount(0);
  expect(lost).toBe(1);
  expect(await triesOnServer(again, assignmentId)).toEqual([["graded", true]]);
});

test("a quiz is not open again when the app closes the moment it is handed in", async ({
  page,
  context,
  academy,
}) => {
  const { course, assignmentId } = await downloadedCourse(page, academy);
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await pick(page, "const");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  // Nothing more is written once what waits is on the device: closed there.
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    let closed = false;
    IDBDatabase.prototype.transaction = function (names, mode, options) {
      if (closed) throw new Error("The app is closed");
      const tx = transaction.call(this, names, mode, options);
      if (mode === "readwrite" && [names].flat().includes("actions")) {
        closed = true;
        tx.addEventListener("complete", () => {
          document.title = "Handed in and closed";
        });
      }
      return tx;
    };
  });
  await submit(page);
  await expect(page).toHaveTitle("Handed in and closed");
  await page.close();
  await reconnect();

  const again = await context.newPage();
  await again.goto("/");
  await expect
    .poll(() => triesOnServer(again, assignmentId), { timeout: 45_000 })
    .toEqual([["graded", true]]);
  await openLesson(again, course, 1);
  await openQuiz(again);
  await expect(again.getByText("Best try")).toBeVisible();
  expect(await triesOnServer(again, assignmentId)).toEqual([["graded", true]]);
});

test("a quiz is said to wait only once it is on the device, also when that is slow", async ({
  page,
  context,
  academy,
}) => {
  const { assignmentId } = await downloadedCourse(page, academy);
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await pick(page, "const");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  // A busy device: what waits takes three seconds to be written.
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (names, mode, options) {
      const tx = transaction.call(this, names, mode, options);
      if (mode === "readwrite" && [names].flat().includes("actions")) {
        const until = Date.now() + 3_000;
        const stay = () => {
          if (Date.now() > until) return;
          tx.objectStore("actions").count().onsuccess = stay;
        };
        stay();
      }
      return tx;
    };
  });
  await submit(page);
  await expect(page.getByText(WAITING)).toBeVisible();
  await page.close();
  await reconnect();

  const again = await context.newPage();
  await again.goto("/");
  await expect
    .poll(() => triesOnServer(again, assignmentId), { timeout: 45_000 })
    .toEqual([["graded", true]]);
});

test("a quiz begun without internet goes on where it was, and signing out asks about it", async ({
  page,
  context,
  academy,
}) => {
  const { course, learner, assignmentId } = await downloadedCourse(
    page,
    academy,
  );
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await pick(page, "const");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await page.close();
  await reconnect();

  const again = await context.newPage();
  await openLesson(again, course, 1);
  await again
    .getByRole("complementary", { name: "Student navigation" })
    .getByRole("button", {
      name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await again.getByRole("menuitem", { name: "Logout" }).click();
  const confirm = again.getByRole("dialog", { name: "Sign out?" });
  await expect(
    confirm.getByText("1 thing you did here is not sent yet"),
  ).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();

  await openQuiz(again);
  await expect(option(again, "const")).toBeChecked();
  // The server does not know this try yet: with internet it is still saved.
  await pick(again, "var");
  await pick(again, "const");
  await expect(again.getByText("Saved", { exact: true })).toBeVisible();
  await again.waitForTimeout(3_000);
  await expect(option(again, "const")).toBeChecked();
  await expect(again.getByText("Saved", { exact: true })).toBeVisible();
  await submit(again);
  await expect(passed(again)).toBeVisible();
  expect(await triesOnServer(again, assignmentId)).toEqual([["graded", true]]);
});

test("a quiz the server will not take says why and gives the answers back", async ({
  page,
  context,
  academy,
}) => {
  const { assignmentId } = await downloadedCourse(page, academy);
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await pick(page, "const");
  await submit(page);
  await expect(page.getByText(WAITING)).toBeVisible();

  // Meanwhile the only try is used on another device.
  const started = await page.request.post(
    `${API}/quiz-assignments/${assignmentId}/attempts`,
    { data: {} },
  );
  const { data } = (await started.json()) as { data: { id: string } };
  const handedIn = await page.request.post(
    `${API}/quiz-attempts/${data.id}/submit`,
    { data: { allowIncomplete: true } },
  );
  expect(handedIn.ok(), await handedIn.text()).toBe(true);

  await reconnect();
  await expect(
    page.getByRole("heading", { name: "Your quiz was not accepted" }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(
    page.getByText("You have used all allowed Quiz attempts.").first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  const notice = page.getByRole("dialog", {
    name: "Your quiz could not be sent",
  });
  await expect(
    notice.getByText("Which keyword declares a constant?"),
  ).toBeVisible();
  await expect(notice.getByText("const", { exact: false })).not.toHaveCount(0);
  expect(await triesOnServer(page, assignmentId)).toEqual([["graded", false]]);
});

test("a quiz opened with internet can be handed in after it went", async ({
  page,
  context,
  academy,
}) => {
  const { assignmentId } = await downloadedCourse(page, academy);
  const saved = page.waitForResponse(
    (reply) =>
      reply.request().method() === "PUT" &&
      /\/quiz-attempts\/[^/]+\/answers/u.test(reply.url()),
  );
  await openQuiz(page);
  await pick(page, "var");
  await saved;

  const reconnect = await cutTheLine(context);
  await pick(page, "const");
  await submit(page);
  await expect(page.getByText(WAITING)).toBeVisible({ timeout: 30_000 });
  await reconnect();
  await expect(passed(page)).toBeVisible({ timeout: 45_000 });
  expect(await triesOnServer(page, assignmentId)).toEqual([["graded", true]]);
});

test("a quiz whose hand-in got no answer is handed in again, and is one try", async ({
  page,
  context,
  academy,
}) => {
  const { assignmentId } = await downloadedCourse(page, academy);
  await openQuiz(page);
  await pick(page, "const");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  let reconnect: (() => Promise<void>) | undefined;
  await context.route(/\/quiz-attempts\/[^/]+\/submit$/u, async (route) => {
    await route.fetch();
    reconnect = await cutTheLine(context);
    await route.abort("connectionfailed");
  });
  await submit(page);
  await expect(page.getByText(WAITING)).toBeVisible({ timeout: 30_000 });
  await reconnect!();
  await expect(passed(page)).toBeVisible({ timeout: 45_000 });
  expect(await triesOnServer(page, assignmentId)).toEqual([["graded", true]]);
});

test("a quiz with a time limit says that it needs the internet", async ({
  page,
  context,
  academy,
}) => {
  const { assignmentId } = await downloadedCourse(page, academy, {
    timeLimitSeconds: 600,
  });
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await expect(
    page.getByText("This quiz has a time limit, so it needs the internet."),
  ).toBeVisible();
  await reconnect();
  expect(await triesOnServer(page, assignmentId)).toEqual([]);
});

test("another account on the same device finds nothing of the quiz, which is graded once the learner is back", async ({
  page,
  context,
  academy,
}) => {
  const { course, learner, assignmentId } = await downloadedCourse(
    page,
    academy,
  );
  const reconnect = await cutTheLine(context);
  await openQuiz(page);
  await pick(page, "const");
  await submit(page);
  await expect(page.getByText(WAITING)).toBeVisible();
  await page.close();
  await context.clearCookies();
  await reconnect();

  const other = await academy.signedInLearner("quizother");
  await academy.giveCourse(other, course);
  const again = await context.newPage();
  await openLesson(again, course, 1);
  await openQuiz(again);
  await expect(option(again, "const")).toBeVisible();
  await expect(option(again, "const")).not.toBeChecked();
  await expect(again.getByText(WAITING)).toHaveCount(0);
  // Theirs alone: opened now, and not handed in by what was kept.
  await again.waitForTimeout(6_000);
  expect(await triesOnServer(again, assignmentId)).toEqual([
    ["in_progress", false],
  ]);
  await again.close();

  await academy.signInAs(learner);
  const back = await context.newPage();
  await back.goto("/");
  await expect
    .poll(() => triesOnServer(back, assignmentId), { timeout: 45_000 })
    .toEqual([["graded", true]]);
});
