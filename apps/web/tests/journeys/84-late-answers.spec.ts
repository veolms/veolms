/**
 * Answers that arrive late, or never.
 *
 * A lesson's description full of unfinished links still opens at once. A
 * delete that ends late closes its own lesson's editor only. A quiz opened
 * for a lesson gives way to the one the lesson then turns out to have, and
 * stays beside it with what was typed. A picture refused before signing in is
 * asked for again afterwards. A quiz whose attempts cannot be read says so
 * and can be asked for again.
 */
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { Page, Route } from "@playwright/test";
import type { Quiz } from "@veolms/contracts";

import { storedDrafts } from "./support/kept-work";
import { CONTROL_URL, PORTS, WEB_URL } from "./support/ports";
import { expect, openLesson, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const HEADERS = { origin: WEB_URL };

/** A request that waits until `release` is called. */
function held() {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { gate, release };
}

test("a description full of unfinished links opens at once, its real link read as words", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const saved = await page.request.patch(
    `${API}/courses/${course.id}/lessons/${course.lessons[0]!.id}`,
    {
      headers: HEADERS,
      data: {
        description: [
          "Read [the guide](https://en.wikipedia.org/wiki/Foo_(bar)) first.",
          `${"[".repeat(5000)}](${"a".repeat(4900)}`,
        ].join("\n"),
      },
    },
  );
  expect(saved.status()).toBe(200);
  await openLesson(page, course, 1);
  await expect(
    page.getByRole("button", { name: "Show more of the lesson description" }),
  ).toContainText("Read the guide first.", { timeout: 60_000 });
});

test("a lesson's delete that ends late leaves the next lesson's editor open", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const answer = held();
  await page.route(
    `**/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}`,
    async (route) => {
      if (route.request().method() === "DELETE") await answer.gate;
      await route.fallback();
    },
  );
  // The full lesson editor opens from a run of AI quizzes: stand one in.
  const reply = (data: unknown) => ({ json: { success: true, data } });
  await page.route("**/v1/ai/availability", (route) =>
    route.fulfill(
      reply({
        available: true,
        enabled: true,
        reason: null,
        model: null,
        tiers: [
          { id: "balanced", model: "m", label: "Balanced", available: true },
        ],
      }),
    ),
  );
  const now = new Date().toISOString();
  await page.route("**/v1/courses/*/question-jobs/latest", (route) =>
    route.fulfill(
      reply({
        job: {
          id: randomUUID(),
          courseId: course.id,
          status: "done",
          settings: {},
          totalItems: 2,
          doneItems: 2,
          quizzesCreated: 2,
          codingCreated: 0,
          skippedItems: 0,
          failedItems: 0,
          error: null,
          createdAt: now,
          startedAt: now,
          finishedAt: now,
          spentUsd: 0,
          items: course.lessons.slice(0, 2).map((lesson, index) => ({
            id: randomUUID(),
            lessonId: lesson.id,
            lessonTitle: `Lesson ${index + 1}`,
            sectionTitle: null,
            position: index + 1,
            status: "done",
            message: null,
            quiz: {
              id: randomUUID(),
              title: "A quiz",
              status: "draft",
              questionCount: 1,
            },
            coding: null,
          })),
        },
      }),
    ),
  );
  const review = async (number: number) => {
    await page
      .getByRole("button", { name: "Open", exact: true })
      .click({ timeout: 90_000 });
    await page
      .getByRole("button", { name: "Review", exact: true })
      .nth(number - 1)
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: `Lesson ${number}` }),
    ).toBeVisible();
  };

  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await review(1);
  await page.getByRole("button", { name: "More lesson options" }).click();
  await page.getByRole("button", { name: "Delete Lesson" }).click();
  await page.getByRole("button", { name: "Hold to Delete" }).focus();
  await page.keyboard.down("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.keyboard.up("Enter");

  // Back to the list, and into the second lesson while the first still goes.
  await page.getByRole("button", { name: "Back to Course Content" }).click();
  await review(2);
  answer.release();
  await expect(page.getByText('Lesson "Lesson 1" deleted.')).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: "Lesson 2" }),
  ).toBeVisible();
});

/** The Edit lesson page's Quiz part: a first question, typed and kept. */
async function typeFirstQuestion(page: Page, lessonId: string, words: string) {
  const added = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/v1\/quizzes\/[^/]+\/questions$/u.test(response.url()),
    { timeout: 90_000 },
  );
  await page
    .getByRole("button", { name: "Single choice", exact: true })
    .click({ timeout: 90_000 });
  const { data } = (await (await added).json()) as { data: Quiz };
  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await prompt.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(words);
  await expect
    .poll(() =>
      storedDrafts(
        page,
        lessonId,
        `quiz:${data.id}.question:${data.editableVersion!.questions[0]!.id}`,
      ),
    )
    .toContainEqual(expect.stringContaining(words));
}

for (const [name, comesBack] of [
  ["being written", false],
  ["opened again", true],
] as const) {
  test(`the lesson's quiz takes its row from one ${name}, which keeps its words beside it`, async ({
    page,
    academy,
  }) => {
    test.setTimeout(300_000);
    const course = await academy.createCourse();
    const lessonId = course.lessons[0]!.id;
    const words = "Which method reads a whole stream into memory?";
    await academy.signInAsAdmin();
    const address = `/courses/${course.id}/edit/lessons/${lessonId}?part=quiz`;
    // A colleague attaches a quiz after the page has read that there is none:
    // the first answers say "none", and Refresh brings the real one.
    let attached = false;
    await page.route("**/v1/courses/*/quiz-assignments", async (route) => {
      if (attached) return route.fallback();
      await route.fulfill({
        json: { success: true, data: [] },
      });
    });
    await page.goto(address);
    await typeFirstQuestion(page, lessonId, words);
    if (comesBack) {
      await page.reload();
      await expect(page.getByText(words).first()).toBeVisible({
        timeout: 90_000,
      });
    }
    await academy.createQuiz(course, 1, {
      questions: [
        {
          prompt: "The colleague's question",
          questionType: "single_choice",
          points: 1,
          options: [
            { text: "Yes", isCorrect: true },
            { text: "No", isCorrect: false },
          ],
        },
      ],
    });
    attached = true;
    // Coming back to the tab reads the lesson's quizzes again.
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );

    // The written quiz stays on screen with its words, beside the lesson's.
    const written = page.getByRole("button", { name: "Draft Lesson 1" });
    await written.click({ timeout: 60_000 });
    await expect(page.getByText("Not attached yet")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText(words).first()).toBeVisible();
    await written.click();
    await page.getByRole("button", { name: /Journey quiz/u }).click();
    await expect(
      page.getByText("The colleague's question").first(),
    ).toBeVisible();
  });
}

/** A one-colour PNG. */
function picture() {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    let crc = 0xffffffff;
    for (const byte of body) {
      crc ^= byte;
      for (let k = 0; k < 8; k += 1)
        crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 20, 150, 140]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

test("a picture refused before signing in is shown after signing in, on the same page", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    lessons: [{ title: "A diagram" }],
  });
  await page.context().route("http://127.0.0.1:9/**", async (route: Route) => {
    if (route.request().method() === "PUT") {
      const received = await fetch(`${CONTROL_URL}/storage/uploads`, {
        method: "POST",
        body: JSON.stringify({ url: route.request().url() }),
      });
      await route.fulfill({ status: received.ok ? 200 : 500, headers: CORS });
      return;
    }
    await route.fulfill({
      headers: { ...CORS, "Content-Type": "image/png" },
      body: picture(),
    });
  });
  // Staff give the lesson a picture on the curriculum card.
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await page.getByText("1. A diagram").click({ timeout: 90_000 });
  await page.getByRole("radio", { name: /^Image/u }).click();
  const attached = page.waitForResponse(
    (response) =>
      response.url().includes("/contents/image") &&
      response.request().method() === "PUT",
  );
  await page.locator('input[aria-label="Upload lesson media"]').setInputFiles({
    name: "diagram.png",
    mimeType: "image/png",
    buffer: picture(),
  });
  expect((await attached).status()).toBe(200);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Lesson changes saved successfully."),
  ).toBeVisible({ timeout: 60_000 });

  // A visitor is refused it, and signs in where they are.
  const learner = await academy.createLearner("picture");
  await academy.giveCourse(learner, course);
  await page.context().clearCookies();
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await openLesson(page, course, 1);
  await expect(page.getByText("Sign in to open this lesson.")).toBeVisible({
    timeout: 90_000,
  });
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  const signIn = page.getByRole("dialog");
  await signIn.getByRole("textbox", { name: "Email" }).fill(learner.email);
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  // The code is emailed by the time the window says so.
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await signIn
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));
  await expect(signIn).toBeHidden();
  const shown = page.getByRole("img", { name: "Lesson image: A diagram" });
  await expect
    .poll(
      () => shown.evaluate((image: HTMLImageElement) => image.naturalWidth),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
});

test("a quiz whose attempts cannot be read says so, and opens on trying again", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse();
  await academy.createQuiz(course, 1, {
    questions: [
      {
        prompt: "Is water wet?",
        questionType: "single_choice",
        points: 1,
        options: [
          { text: "Yes", isCorrect: true },
          { text: "No", isCorrect: false },
        ],
      },
    ],
  });
  const learner = await academy.signedInLearner("no_attempts_read");
  await academy.giveCourse(learner, course);
  let down = true;
  await page.route("**/v1/me/quizzes", async (route) => {
    if (down) return route.fulfill({ status: 500, json: {} });
    await route.fallback();
  });
  await page.goto(`/learn/${course.slug}/lecture-1?view=quiz`);
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible({ timeout: 90_000 });
  down = false;
  await again.click();
  await expect(page.getByText("Is water wet?")).toBeVisible({
    timeout: 60_000,
  });
});
