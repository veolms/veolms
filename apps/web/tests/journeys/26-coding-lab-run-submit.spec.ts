/**
 * Run and Submit on the full coding lab page. A learner opens the lesson's
 * coding practice from its More menu, runs the starter code (it fails, and
 * the result says how many cases passed), writes a correct answer, runs it
 * again (all pass), then submits and sees the lab accepted and marked solved.
 *
 * The lab is an ordinary function lab on the lesson.
 */
import type { Page } from "@playwright/test";
import { CONTROL_URL } from "./support/ports";
import {
  type Academy,
  expect,
  lessonInList,
  openLesson,
  test,
} from "./support/test";

/** A learner with a free course opens the lab of its first lesson. */
async function openLab(page: Page, academy: Academy) {
  const course = await academy.createCourse({ pricing: "free" });
  const learner = await academy.signedInLearner("labrunner");
  await academy.giveCourse(learner, course);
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

  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Coding practice" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/practice/${course.slug}/[^/]+`, "u"),
    { timeout: 60_000 },
  );
  return course;
}

test("a learner runs a coding lab, fixes it, and submits it as solved", async ({
  page,
  academy,
}) => {
  // The lab's code editor and runner are built on first use by the dev server.
  test.setTimeout(300_000);
  await openLab(page, academy);

  // The starter code is wrong: Run says so, case by case.
  const results = page.getByRole("tabpanel", { name: /^Test Result/u });
  const run = page.getByRole("button", { name: "Run", exact: true });
  await expect(run).toBeEnabled({ timeout: 60_000 });
  await run.click();
  await expect(results).toContainText("Wrong Answer", { timeout: 60_000 });
  await expect(results).toContainText("0 / 2 passed");
  await expect(results.getByRole("tab", { name: /Case 1/u })).toBeVisible();

  // A correct answer passes every case.
  const code = page.getByRole("textbox", { name: "Code editor, index.js" });
  await code.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("function double(n) {\n  return n * 2;\n}\n");
  await run.click();
  await expect(results).toContainText("Accepted", { timeout: 60_000 });
  await expect(results).toContainText("2 / 2 passed");

  // Submit counts it: the lab is accepted and marked solved, but only once
  // the server has answered. The page's own run never makes it Solved.
  // (Honest code cannot be made to pass here and fail on the server, so this
  // checks the wait: nothing counts before the submit request is answered.)
  await test.step("nothing is Solved before the server answers the submit", async () => {
    const resultPanel = page.getByRole("tabpanel", {
      name: "Result",
      exact: true,
    });
    // The reply is held until both checks below are done, so they cannot
    // race with it.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held: () => void = () => {};
    const submitHeld = new Promise<void>((resolve) => {
      held = resolve;
    });
    const submitUrl = /\/coding-assignments\/[^/]+\/submissions$/u;
    await page.route(submitUrl, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      held();
      await gate;
      return route.continue();
    });
    const submitAnswered = page.waitForResponse(
      (reply) =>
        reply.request().method() === "POST" && submitUrl.test(reply.url()),
      { timeout: 60_000 },
    );
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await submitHeld;
    try {
      expect(await page.getByText("Solved", { exact: true }).count()).toBe(0);
      expect(
        await resultPanel.getByRole("heading", { name: "Accepted" }).count(),
      ).toBe(0);
    } finally {
      release();
    }
    await submitAnswered;
    await page.unroute(submitUrl);
    await expect(
      resultPanel.getByRole("heading", {
        name: /^(Checking your code on ProCodrr…|Accepted)$/u,
      }),
    ).toBeVisible();
  });
  await expect(page.getByText("2 / 2 tests passed")).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    page
      .getByRole("tabpanel", { name: "Result", exact: true })
      .getByRole("heading", { name: "Accepted" }),
  ).toBeVisible();
  await expect(page.getByText("Solved", { exact: true }).first()).toBeVisible();
});

test("on a shared computer the next learner starts fresh, and leaving while the tests run sends nothing", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await openLab(page, academy);
  const lab = page.url();
  const code = page.getByRole("textbox", { name: "Code editor, index.js" });

  await test.step("the first learner leaves while a slow answer is still being tested", async () => {
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/submissions$/u.test(request.url()))
        sent.push(request.url());
    });
    await code.click({ timeout: 60_000 });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText(
      "function double(n) {\n  const end = Date.now() + 1500;\n  while (Date.now() < end);\n  return n * 2; // typed by the first\n}\n",
    );
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    // Within the page: a reload would end the run in any case.
    await page.goBack();
    await expect(code).toBeHidden();
    await page.waitForTimeout(6_000);
    expect(sent).toEqual([]);
  });

  await test.step("the next learner sees the starting code, not the first one's", async () => {
    const next = await academy.signedInLearner("labnext");
    await academy.giveCourse(next, course);
    await page.goto(lab);
    await expect(code).toContainText("return 1;", { timeout: 60_000 });
    await expect(code).not.toContainText("typed by the first");
  });

  await test.step("someone who signs in from another tab does not get the open code", async () => {
    const saved = page.waitForResponse(/\/draft$/u);
    await code.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText("// typed by the second");
    await saved;
    await page.reload();
    await expect(code).toContainText("typed by the second", {
      timeout: 60_000,
    });
    const third = await academy.signedInLearner("labthird");
    await academy.giveCourse(third, course);
    // What signing out and in again tells the other tabs.
    const otherTab = await page.context().newPage();
    await otherTab.goto("/courses");
    await otherTab.evaluate(() => {
      localStorage.removeItem("veolms-session-present");
      localStorage.setItem("veolms-session-present", "1");
    });
    await expect(code).toContainText("return 1;", { timeout: 60_000 });
    await expect(code).not.toContainText("typed by the second");
  });
});

test("while the server is still the older one, a submit is accepted and stored once", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  await openLab(page, academy);
  // During a release the new page can reach a server from before attempt ids:
  // it refuses the id, and answers a submit without one in its old form.
  const submitUrl = /\/coding-assignments\/[^/]+\/submissions$/u;
  let stored = 0;
  await page.route(submitUrl, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    if ((request.postDataJSON() as { attemptId?: string }).attemptId) {
      return route.fulfill({
        status: 400,
        headers: {
          "access-control-allow-origin": new URL(page.url()).origin,
          "access-control-allow-credentials": "true",
        },
        json: {
          success: false,
          error: {
            code: "REQUEST_VALIDATION_FAILED",
            message: "The request does not match the documented schema.",
          },
        },
      });
    }
    stored += 1;
    return route.continue();
  });

  const code = page.getByRole("textbox", { name: "Code editor, index.js" });
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled({ timeout: 60_000 });
  await code.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("function double(n) {\n  return n * 2;\n}\n");
  await page.getByRole("button", { name: "Submit", exact: true }).click();

  await expect(
    page
      .getByRole("tabpanel", { name: "Result", exact: true })
      .getByRole("heading", { name: "Accepted" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("2 / 2 tests passed")).toBeVisible();
  // Longer than the first automatic resend (5 seconds), by the page's own
  // timers: a slow page is late with both.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 8_000)));
  expect(stored).toBe(1);
});

test("the number keys and Ctrl+arrows still change the page from the coding lab", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  await openLab(page, academy);
  const lab = page.url();
  const run = page.getByRole("button", { name: "Run", exact: true });

  for (const keys of ["Control+ArrowDown", "1"]) {
    await page.goto(lab);
    await expect(run).toBeEnabled({ timeout: 60_000 });
    // Not in the code: there the keys are typed.
    await run.focus();
    await page.keyboard.press(keys);
    await expect(page, keys).not.toHaveURL(/\/practice\//u);
  }
});
