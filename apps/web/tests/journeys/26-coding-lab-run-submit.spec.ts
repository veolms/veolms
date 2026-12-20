/**
 * Run and Submit on the full coding lab page. A learner opens the lesson's
 * coding practice from its More menu, runs the starter code (it fails, and
 * the result says how many cases passed), writes a correct answer, runs it
 * again (all pass), then submits and sees the lab accepted and marked solved.
 *
 * The lab is an ordinary function lab on the lesson.
 */
import { CONTROL_URL } from "./support/ports";
import { expect, lessonInList, openLesson, test } from "./support/test";

test("a learner runs a coding lab, fixes it, and submits it as solved", async ({
  page,
  academy,
}) => {
  // The lab's code editor and runner are built on first use by the dev server.
  test.setTimeout(300_000);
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
