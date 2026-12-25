/**
 * The coding challenge, as a learner goes through it. Staff set it up through
 * the API: a free course with one lab a day for three days, imported and
 * published as a challenge. The learner reads about it, starts it, solves the
 * first problem and finds the next one "Up next"; a later problem opened by
 * its address says it is not open yet; and the last one hides its pattern, so
 * the learner names it and says why before the editor opens, is told what it
 * was after passing, and sees it found on the pattern map.
 */
import type { Page } from "@playwright/test";
import type { ChallengeDefinitionInput } from "@veolms/contracts";

import { CONTROL_URL, PORTS, WEB_URL } from "./support/ports";
import { expect, test, type TestCourse } from "./support/test";

const PATTERNS = [
  { key: "table", name: "Counting table" },
  { key: "window", name: "Sliding window" },
  { key: "halving", name: "Halving" },
];
const HIDDEN = PATTERNS[2]!;
const TITLES = ["Double the price", "Double the stock", "Double the reward"];

/** A published "double(n)" lab on one lesson; returns its assignment id. */
async function createLab(course: TestCourse, index: number): Promise<string> {
  const response = await fetch(`${CONTROL_URL}/note-labs`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[index]!.id,
      title: TITLES[index],
      statement: "Write `double(n)`. It returns n times two.",
      starter: "function double(n) {\n  return 1;\n}\n",
      answer: "function double(n) {\n  return n * 2;\n}\n",
      entry: { file: "index.js", name: "double" },
    }),
  });
  if (!response.ok) throw new Error(`Lab setup: ${await response.text()}`);
  return ((await response.json()) as { assignmentId: string }).assignmentId;
}

/** Staff import the challenge file and publish it. */
async function publishChallenge(
  session: { name: string; value: string },
  courseId: string,
  definition: ChallengeDefinitionInput,
) {
  const url = `http://127.0.0.1:${PORTS.api}/v1/courses/${courseId}/challenge`;
  const headers = {
    Cookie: `${session.name}=${session.value}`,
    Origin: WEB_URL,
  };
  for (const [method, path, body] of [
    ["PUT", url, JSON.stringify({ definition })],
    ["POST", `${url}/publish`, undefined],
  ] as const) {
    const response = await fetch(path, {
      method,
      headers: body
        ? { ...headers, "Content-Type": "application/json" }
        : headers,
      body,
    });
    const text = await response.text();
    // A refused file answers 200 too, with what is wrong in it.
    if (!response.ok || !text.includes('"saved":true')) {
      throw new Error(`Challenge ${method} ${response.status}: ${text}`);
    }
  }
}

/** Writes a right answer in the open lab, submits it, and sees it accepted. */
async function solve(page: Page) {
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Code editor, index.js" }).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("function double(n) {\n  return n * 2;\n}\n");
  await submit.click();
  await expect(
    page
      .getByRole("tabpanel", { name: "Result", exact: true })
      .getByRole("heading", { name: "Accepted" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("2 / 2 tests passed")).toBeVisible();
}

/** The challenge's home offers this problem, and no other, as the next one. */
async function expectUpNext(page: Page, title: string) {
  await expect(
    page
      .getByRole("region", { name: "Up next", exact: true })
      .getByRole("heading", { name: title, exact: true }),
  ).toBeVisible({ timeout: 60_000 });
}

test("a learner starts a coding challenge, solves it in order, and finds a hidden pattern", async ({
  page,
  academy,
}) => {
  // The lab and challenge pages are built on first use by the dev server.
  test.setTimeout(300_000);
  const course = await academy.createCourse({ pricing: "free" });
  const labs: string[] = [];
  for (const index of [0, 1, 2]) labs.push(await createLab(course, index));
  const slug = `journey-${course.id.slice(0, 8)}`;
  const challengeTitle = "Three days of doubling";
  const admin = await academy.adminSession();
  await publishChallenge(admin.session, course.id, {
    slug,
    title: challengeTitle,
    intro: "Solve one problem a day.",
    whyPatterns: "One way of solving fits many problems.",
    howADay: [{ title: "Solve", minutes: 30, body: "One problem." }],
    settings: { solvesToFind: 1 },
    phases: [
      {
        key: "start",
        title: "The start",
        fromDay: 1,
        toDay: 3,
        projectKey: "shop",
      },
    ],
    projects: [{ key: "shop", name: "a shop", description: "A small shop." }],
    patterns: PATTERNS.map((pattern) => ({
      ...pattern,
      phaseKey: "start",
      group: "Start here",
      meaning: "What it means.",
      whenToUse: "When it fits.",
      example: "A tiny example.",
      realWork: "Used in real work.",
    })),
    parts: [],
    dayPlan: course.lessons.map((lesson, index) => ({
      day: index + 1,
      lessonId: lesson.id,
      kind: index === 2 ? "review" : "learn",
    })),
    items: labs.map((assignmentId, index) => ({
      assignmentId,
      day: index + 1,
      position: 1,
      patternKey: PATTERNS[index]!.key,
      type: "core",
      hidePattern: index === 2,
    })),
  });
  const learner = await academy.signedInLearner("challenger");
  await academy.giveCourse(learner, course);

  const home = new RegExp(`/challenge/${slug}$`, "u");
  const lab = (index: number) => `/practice/${course.slug}/${labs[index]}`;
  const editor = page.getByRole("textbox", { name: "Code editor, index.js" });
  const startProblem = page.getByRole("link", { name: "Start problem" });
  const next = page.getByRole("link", { name: "Next", exact: true });

  await test.step("starts the challenge from its About page", async () => {
    await page.goto(`/challenge/${slug}/about`);
    await expect(
      page.getByRole("heading", { name: challengeTitle }),
    ).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Start the challenge" }).click();
    await expect(page).toHaveURL(home, { timeout: 60_000 });
    await expectUpNext(page, TITLES[0]!);
  });

  await test.step("solves the first problem and finds the second up next", async () => {
    await startProblem.click();
    await expect(page).toHaveURL(new RegExp(`${lab(0)}$`, "u"));
    await solve(page);
    await next.click();
    await expect(page).toHaveURL(home);
    await expectUpNext(page, TITLES[1]!);
  });

  await test.step("cannot open a later problem before its turn", async () => {
    await page.goto(lab(2));
    const question = page.getByRole("dialog", { name: /^Practice:/u });
    await expect(question).toContainText(
      `This opens when "${TITLES[1]}" passes.`,
      { timeout: 60_000 },
    );
    await expect(editor).toHaveCount(0);
    await question.getByRole("link", { name: /challenge/iu }).click();
    await expect(page).toHaveURL(home);
    await expectUpNext(page, TITLES[1]!);
  });

  await test.step("solves the second problem", async () => {
    await startProblem.click();
    await solve(page);
    await next.click();
    await expectUpNext(page, TITLES[2]!);
  });

  await test.step("names the hidden pattern before the editor opens", async () => {
    await startProblem.click();
    const choice = page.getByRole("radio", { name: HIDDEN.name });
    const reason = page.getByRole("textbox", { name: /^Why this one\?/u });
    const lock = page.getByRole("button", { name: "Lock in and solve" });
    await expect(lock).toBeDisabled({ timeout: 60_000 });
    await expect(editor).toHaveCount(0);

    // A long enough reason without a choice is not enough, nor is a choice
    // with too short a reason.
    const why = "Each step throws away half of what is left.";
    await reason.fill(why);
    await expect(lock).toBeDisabled();
    await choice.check();
    await expect(lock).toBeEnabled();
    await reason.fill("Too short.");
    await expect(lock).toBeDisabled();
    await reason.fill(why);
    await lock.click();
    await expect(editor).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(`This problem was`)).toHaveCount(0);
  });

  await test.step("is told the pattern after passing and sees it found", async () => {
    await solve(page);
    await expect(
      page.getByRole("region", { name: "The pattern" }),
    ).toContainText(`This problem was ${HIDDEN.name}.`, { timeout: 60_000 });
    await page.getByRole("link", { name: "See the pattern map" }).click();
    await expect(
      page.getByRole("heading", { name: "1 of 3 found" }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByRole("button", {
        name: new RegExp(`${HIDDEN.name}.*Found`, "u"),
      }),
    ).toBeVisible();
    // Problems that showed their pattern's name found nothing.
    for (const { name } of PATTERNS.slice(0, 2)) {
      await expect(
        page.getByRole("button", {
          name: new RegExp(`${name}.*Not started`, "u"),
        }),
      ).toBeVisible();
    }
  });
});
