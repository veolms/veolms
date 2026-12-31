/**
 * The coding challenge, as a learner goes through it. Staff set it up through
 * the API: a free course of two days that comes first, and a free course with
 * one problem a day for three days, published as a challenge. One learner
 * watches a day's video, which is the first course's own, works through the
 * day, gets into and out of the editor with the keyboard, misses the quick
 * check and is sent to what to watch. Another passes it, gets a problem wrong
 * and then right, solves in order, names a hidden pattern (on a phone) before
 * the editor opens, is told what it was after passing, and asks a question
 * whose link staff can open.
 */
import type { Page } from "@playwright/test";
import type { ChallengeDefinitionInput } from "@veolms/contracts";

import { CONTROL_URL, PORTS, WEB_URL } from "./support/ports";
import { expect, test, type Academy, type TestCourse } from "./support/test";

const PATTERNS = [
  { key: "table", name: "Counting table" },
  { key: "window", name: "Sliding window" },
  { key: "halving", name: "Halving" },
];
const HIDDEN = PATTERNS[2]!;
const TITLES = ["Double the price", "Double the stock", "Double the reward"];
const BASICS = ["Double a step", "Double a coin", "Double a cup"];

const RIGHT = "function double(n) {\n  return n * 2;\n}\n";
const WRONG = "function double(n) {\n  return n + 1;\n}\n";

/** A published "double(n)" lab on one lesson; returns its assignment id. */
async function createLab(
  course: TestCourse,
  lesson: number,
  title: string,
  hints: { id: string; body: string; unlockAfterFailedSubmits: number }[] = [],
): Promise<string> {
  const response = await fetch(`${CONTROL_URL}/note-labs`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[lesson]!.id,
      title,
      statement: "Write `double(n)`. It returns n times two.",
      starter: "function double(n) {\n  return 1;\n}\n",
      answer: RIGHT,
      entry: { file: "index.js", name: "double" },
      hints,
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

const editorOf = (page: Page) =>
  page.getByRole("textbox", { name: "Code editor, index.js" });

/** Writes this code in the open problem and submits it. */
async function submit(page: Page, code: string) {
  const button = page.getByRole("button", { name: "Submit", exact: true });
  await expect(button).toBeEnabled({ timeout: 60_000 });
  await editorOf(page).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(code);
  await button.click();
}

/** Submits a right answer and is told the problem is solved. */
async function solve(page: Page) {
  await submit(page, RIGHT);
  await expect(
    page.getByRole("heading", { name: "Solved", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("region", { name: "Result" })).toContainText(
    "All 2 tests passed.",
  );
}

/** Submits a wrong answer and is told which test failed. */
async function fail(page: Page) {
  await submit(page, WRONG);
  await expect(
    page.getByRole("heading", { name: /^\d of 2 tests passed$/u }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("First one that failed:")).toBeVisible();
}

/** The challenge's home offers this problem, and no other, as the next one. */
async function expectUpNext(page: Page, title: string) {
  await expect(
    page
      .getByRole("region", { name: "Up next", exact: true })
      .getByRole("heading", { name: title, exact: true }),
  ).toBeVisible({ timeout: 60_000 });
}

const CHALLENGE_TITLE = "Three days of doubling";

/** Both courses with their problems, imported and published as a challenge. */
async function createChallenge(academy: Academy) {
  const before = await academy.createCourse({
    pricing: "free",
    // The last one is a lesson of the course and no day of the challenge.
    lessons: [
      { title: "Small steps", description: "00:00 Welcome\n00:06 The idea" },
      { title: "Small sums" },
      { title: "Small talk" },
    ],
  });
  const basics: string[] = [];
  for (const [index, title] of BASICS.entries())
    basics.push(await createLab(before, index === 2 ? 1 : 0, title));
  const course = await academy.createCourse({ pricing: "free" });
  const labs: string[] = [];
  for (const [index, title] of TITLES.entries())
    labs.push(
      await createLab(course, index, title, [
        { id: "hint-1", body: "Add it twice.", unlockAfterFailedSubmits: 2 },
      ]),
    );
  const slug = `journey-${course.id.slice(0, 8)}`;
  const admin = await academy.adminSession();
  await publishChallenge(admin.session, course.id, {
    slug,
    prerequisite: {
      courseId: before.id,
      groups: [{ key: "first", name: "First steps" }],
      dayPlan: before.lessons.slice(0, 2).map((lesson, index) => ({
        day: index + 1,
        lessonId: lesson.id,
        groupKey: "first",
      })),
      questions: basics.map((assignmentId) => ({
        assignmentId,
        quickCheck: true,
      })),
    },
    title: CHALLENGE_TITLE,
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
  return {
    before,
    course,
    labs,
    slug,
    home: new RegExp(`/challenge/${slug}$`, "u"),
    lab: (index: number) => `/practice/${course.slug}/${labs[index]}`,
  };
}

/** Starts the challenge from its About page. */
async function start(page: Page, slug: string, home: RegExp) {
  await page.goto(`/challenge/${slug}/about`);
  await expect(
    page.getByRole("heading", { name: CHALLENGE_TITLE }),
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Start the challenge" }).click();
  await expect(page).toHaveURL(home, { timeout: 60_000 });
}

/** Starts the quick check and opens its question. */
async function openQuickCheck(page: Page) {
  await page.getByRole("link", { name: "Take the quick check" }).click();
  await page.getByRole("button", { name: "Start the check" }).click();
  await page.getByRole("link", { name: "Open the first question" }).click();
}

test("a learner in the first days solves a day's question, misses the quick check, and is told what to watch", async ({
  page,
  academy,
}) => {
  // The lab and challenge pages are built on first use by the dev server.
  test.setTimeout(300_000);
  const { before, course, slug, home, lab } = await createChallenge(academy);
  const learner = await academy.signedInLearner("beginner");
  await academy.giveCourse(learner, course);
  await academy.giveCourse(learner, before);

  await test.step("starts with the first day", async () => {
    await start(page, slug, home);
    await expectUpNext(page, "Day 1. Small steps");
    await page.getByRole("link", { name: "Start Day 1" }).click();
  });

  await test.step("watches the day's video, which the linked course keeps, and goes on to the next day's", async () => {
    // The file asked for is the first course's own lesson video.
    const played = (lesson: number) =>
      expect
        .poll(
          async () =>
            (await academy.videoFilesRequested(before, lesson)).some(
              ({ file, status }) => file.endsWith(".m4s") && status === 200,
            ),
          { timeout: 60_000 },
        )
        .toBe(true);
    await page
      .getByRole("button", { name: "Play Day 1. Small steps" })
      .click({ timeout: 60_000 });
    await played(1);
    await page.getByRole("button", { name: /^Next lesson/u }).click();
    await expect(
      page.getByRole("heading", { name: "Day 2. Small sums" }),
    ).toBeVisible();
    await played(2);
  });

  await test.step("changes the day in the small player and is still in the challenge", async () => {
    const small = (lesson: string) =>
      page.getByLabel(new RegExp(`^Mini player for .*${lesson}`, "u"));
    /** Its buttons show while the mouse is on the picture, which moves. */
    const press = (lesson: string, button: string | RegExp) =>
      expect(async () => {
        await small(lesson)
          .getByRole("region", { name: /^Mini player video/u })
          .hover({ timeout: 2_000 });
        await small(lesson)
          .getByRole("button", { name: button })
          .click({ timeout: 2_000 });
      }).toPass({ timeout: 60_000 });
    const makeSmall = () =>
      page.getByRole("button", { name: "Minimize", exact: true }).click();
    const opensDay = async (day: number, title: string, question: string) => {
      await expect(page).toHaveURL(
        `/challenge/${slug}/video/${before.lessons[day - 1]!.id}`,
      );
      await expect(
        page.getByRole("heading", { name: `Day ${day}. ${title}` }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(question, "u") }).first(),
      ).toBeVisible();
    };

    await makeSmall();
    await press("Small sums", "Previous lesson");
    await press("Small steps", /^Expand \[/u);
    await opensDay(1, "Small steps", BASICS[0]!);

    // The same from the list under the small video.
    await page
      .getByRole("button", { name: "Play Day 1. Small steps" })
      .or(page.getByRole("button", { name: "Minimize", exact: true }))
      .first()
      .waitFor();
    await makeSmall();
    await small("Small steps")
      .getByRole("button", { name: "Expand curriculum menu" })
      .click();
    await small("Small steps").getByText("Small sums").click();
    await press("Small sums", /^Expand \[/u);
    await opensDay(2, "Small sums", BASICS[2]!);

    // No day of the challenge: its home, not the course's page.
    await makeSmall();
    await press("Small sums", "Next lesson");
    await press("Small talk", /^Expand \[/u);
    await expectUpNext(page, "Day 1. Small steps");
    await expect(page).toHaveURL(home);
    await page.goto(`/challenge/${slug}/video/${before.lessons[0]!.id}`);
  });

  await test.step("opens the day that plays small, and only one video plays", async () => {
    const videos = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("video")]
          .filter((video) => !video.paused)
          .map((video) => video.currentTime),
      );
    const small = page.getByLabel(/^Mini player for .*Small steps/u);
    // From its beginning, wherever the steps before left it.
    await page
      .getByRole("button", { name: "Play Day 1. Small steps" })
      .click({ timeout: 60_000 });
    // Moving, not only asked to play: made small before that, it stands still.
    await expect.poll(async () => (await videos())[0] ?? 0).toBeGreaterThan(0);
    await page.evaluate(() => {
      const playing = [...document.querySelectorAll("video")].find(
        (video) => !video.paused,
      );
      playing!.currentTime = 4;
    });
    await expect.poll(async () => (await videos())[0] ?? 0).toBeGreaterThan(4);
    // The button hides while the video plays, until the mouse is on it.
    await page.getByRole("region", { name: /^Lesson video player/u }).hover();
    await page.getByRole("button", { name: "Minimize", exact: true }).click();
    await expect(small).toBeVisible();
    await expect(page).toHaveURL(home);
    await expect
      .poll(async () => (await videos())[0] ?? 0)
      .toBeGreaterThan(4.5);

    await page
      .getByRole("link", { name: /^Day 1\. Small steps/u })
      .first()
      .click();
    await expect(small).toHaveCount(0);
    await expect
      .poll(async () => (await videos()).length, { timeout: 60_000 })
      .toBe(1);
    // It goes on where it was: from the start it could not be here so soon.
    await expect
      .poll(async () => (await videos())[0] ?? 0, { timeout: 3_000 })
      .toBeGreaterThan(4);
    // Longer than a second video would need to start.
    await page.waitForTimeout(1_500);
    expect((await videos()).length).toBeLessThanOrEqual(1);
  });

  await test.step("leaves the day through the menu, and its video stays small, also after a refresh", async () => {
    const small = page.getByLabel(/^Mini player for .*Small steps/u);
    const place = () =>
      page.evaluate(
        () =>
          [...document.querySelectorAll("video")].find(
            (video) => video.currentSrc !== "",
          )?.currentTime ?? 0,
      );
    await page.getByRole("link", { name: "Home", exact: true }).click();
    await expect(small).toBeVisible();
    await expect.poll(place).toBeGreaterThan(4);
    await page.reload();
    // A page loaded again takes a while here to get its small player.
    await expect(small).toBeVisible({ timeout: 60_000 });
    await expect.poll(place).toBeGreaterThan(4);
    await small.hover();
    await small.getByRole("button", { name: "Close", exact: true }).click();
    await expect(small).toHaveCount(0);
  });

  await test.step("on a phone, the day's small video leaves Run and Submit free", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/challenge/${slug}/video/${before.lessons[0]!.id}`);
    await page
      .getByRole("button", { name: "Play Day 1. Small steps" })
      .click({ timeout: 60_000 });
    await expect(
      page.getByRole("region", { name: /^Lesson video player/u }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: new RegExp(BASICS[0]!, "u") })
      .first()
      .click();
    const small = page.getByLabel(/^Mini player for .*Small steps/u);
    await expect(small).toBeVisible();
    // A trial click waits until the button itself would get the tap.
    for (const name of ["Run", "Submit"]) {
      await page
        .getByRole("button", { name, exact: true })
        .click({ trial: true, timeout: 20_000 });
    }
    await small.getByRole("button", { name: "Close mini player" }).click();
    await expect(small).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step("closes a video that was small before the problem opened", async () => {
    await page.goto(`/challenge/${slug}/video/${before.lessons[0]!.id}`);
    await page
      .getByRole("button", { name: "Play Day 1. Small steps" })
      .click({ timeout: 60_000 });
    await page.getByRole("region", { name: /^Lesson video player/u }).hover();
    await page.getByRole("button", { name: "Minimize", exact: true }).click();
    const small = page.getByLabel(/^Mini player for .*Small steps/u);
    await expect(small).toBeVisible();
    await page.goto(`/practice/${before.slug}`);
    await expect(small).toBeVisible({ timeout: 60_000 });
    await page
      .getByRole("link", { name: new RegExp(`: ${BASICS[0]!}$`, "u") })
      .click({ timeout: 60_000 });
    await expect(
      page.getByRole("button", { name: "Submit", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await small.hover();
    await small.getByRole("button", { name: "Close", exact: true }).click();
    await expect(small).toHaveCount(0);
  });

  await test.step("closes the chapters with Escape, and the day stays open", async () => {
    const day = `/challenge/${slug}/video/${before.lessons[0]!.id}`;
    const chapters = page.getByRole("complementary", { name: "Chapters" });
    await page.goto(day);
    await page
      .getByRole("button", { name: "Play Day 1. Small steps" })
      .click({ timeout: 60_000 });
    // Held still: at its end the short video covers its own controls.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const playing = [...document.querySelectorAll("video")].find(
            (video) => !video.paused,
          );
          playing?.pause();
          return Boolean(playing);
        }),
      )
      .toBe(true);
    await expect(async () => {
      await page
        .getByRole("region", { name: /^Lesson video player/u })
        .hover({ timeout: 2_000 });
      await page
        .getByRole("button", { name: "Open chapters" })
        .click({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await expect(chapters).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(chapters).toHaveCount(0);
    await expect(page).toHaveURL(day);
    // With nothing open beside it, Escape leads home as before.
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(home);
    await page.goto(day);
  });

  await test.step("solves the day's question", async () => {
    await page
      .getByRole("link", { name: new RegExp(BASICS[0]!, "u") })
      .first()
      .click({ timeout: 60_000 });
    await solve(page);
    await expect(
      page.getByRole("link", { name: `Next: ${BASICS[1]}` }),
    ).toBeVisible();
  });

  await test.step("answers the next one without internet, and it counts once back online", async () => {
    await page.getByRole("link", { name: `Next: ${BASICS[1]}` }).click();
    await expect(
      page.getByRole("heading", { name: BASICS[1]!, exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(editorOf(page)).toBeVisible({ timeout: 60_000 });

    // With the keyboard only: into the editor, told the way out, and out.
    const wayOut = page.getByText("Press Esc, then Tab, to leave the editor");
    await page.getByRole("button", { name: "Start the code again" }).focus();
    await expect(wayOut).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(editorOf(page)).toBeFocused();
    await expect(wayOut).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(editorOf(page)).not.toBeFocused();
    await expect(wayOut).toHaveCount(0);
    // The menu behind this screen is out of its reach.
    await page.getByRole("button", { name: "Leave this problem" }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(
      page
        .getByRole("complementary", { name: "Student navigation" })
        .locator(":focus"),
    ).toHaveCount(0);

    await page.context().setOffline(true);
    await submit(page, RIGHT);
    await expect(
      page.getByText("will be sent when you are back online"),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByRole("heading", { name: "Solved", exact: true }),
    ).toHaveCount(0);
    await page.context().setOffline(false);
    await expect(
      page.getByRole("heading", { name: "Solved", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
  });

  await test.step("cannot open the challenge's own problems yet", async () => {
    await page.goto(lab(0));
    await expect(
      page.getByText("It opens after the 2 Days or the quick check."),
    ).toBeVisible({ timeout: 60_000 });
    await expect(editorOf(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Go to the challenge" }).click();
    await expect(page).toHaveURL(home);
  });

  await test.step("misses the quick check and is sent to the days to watch", async () => {
    await openQuickCheck(page);
    await fail(page);
    await page.goto(`/challenge/${slug}/quick-check`);
    await page.getByRole("button", { name: "Finish the check" }).click();
    await expect(
      page.getByRole("heading", { name: "Not all of them yet" }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByRole("button", { name: "Start the check" }),
    ).toHaveCount(0);
    await page.getByRole("link", { name: /^First steps/u }).click();
    await expect(
      page.getByRole("heading", { name: /Small steps/u }).first(),
    ).toBeVisible({ timeout: 60_000 });
  });
});

test("a learner passes the quick check, solves problems in order, and finds a hidden pattern", async ({
  page,
  academy,
}) => {
  test.setTimeout(400_000);
  const { before, course, labs, slug, home, lab } =
    await createChallenge(academy);
  const learner = await academy.signedInLearner("challenger");
  await academy.giveCourse(learner, course);
  await academy.giveCourse(learner, before);

  const editor = editorOf(page);
  const startProblem = page.getByRole("link", { name: "Start problem" });
  /** A day's last problem leads home, where the next day's is up next. */
  const goHome = async (day: number, title: string) => {
    await expect(page.getByRole("region", { name: "Result" })).toContainText(
      `Day ${day} is done.`,
    );
    await page.getByRole("button", { name: "Back to home" }).click();
    await expect(page).toHaveURL(home);
    await expectUpNext(page, title);
  };

  await test.step("passes the quick check, which opens the challenge", async () => {
    await start(page, slug, home);
    await openQuickCheck(page);
    await solve(page);
    await page.getByRole("button", { name: "Back to the quick check" }).click();
    await expect(
      page.getByRole("heading", { name: "You passed. Days 1–3 are open" }),
    ).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Go to Days 1–3" }).click();
    await expectUpNext(page, TITLES[0]!);
  });

  await test.step("gets the first problem wrong, then right", async () => {
    await startProblem.click();
    await expect(page).toHaveURL(new RegExp(`${lab(0)}$`, "u"));
    await fail(page);
    await expect(
      page.getByRole("button", { name: "Hint 1 opens after 1 more try" }),
    ).toBeVisible();
    await solve(page);
    await goHome(1, TITLES[1]!);
  });

  await test.step("cannot open a later problem before its turn", async () => {
    await page.goto(lab(2));
    const question = page.getByRole("dialog", { name: /^Practice:/u });
    await expect(question).toContainText(
      `It opens when "${TITLES[1]}" passes.`,
      { timeout: 60_000 },
    );
    await expect(editor).toHaveCount(0);
    await question.getByRole("button", { name: "Go to the challenge" }).click();
    await expect(page).toHaveURL(home);
    await expectUpNext(page, TITLES[1]!);
  });

  await test.step("solves the second problem", async () => {
    await startProblem.click();
    await solve(page);
    await goHome(2, TITLES[2]!);
  });

  await test.step("names the hidden pattern before the editor opens", async () => {
    await startProblem.click();
    const choice = page.getByRole("radio", { name: HIDDEN.name });
    const reason = page.getByRole("textbox", { name: "Why do you think so?" });
    const lock = page.getByRole("button", { name: "Lock my pick" });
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
    // A phone shows one part at a time: the pick leads to the code.
    const window = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Pattern", exact: true }).click();
    await lock.click();
    await expect(editor).toBeVisible({ timeout: 60_000 });
    await page.setViewportSize(window);
    await expect(page.getByText("The pattern was")).toHaveCount(0);
  });

  await test.step("is told the pattern after passing and sees it found", async () => {
    await solve(page);
    await expect(page.getByText(`The pattern was ${HIDDEN.name}`)).toBeVisible({
      timeout: 60_000,
    });
    await page.goto(`/challenge/${slug}/patterns`);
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

  await test.step("asks about a problem, and staff open the question by its link", async () => {
    const words = "Why not add it?";
    const asked = await fetch(
      `http://127.0.0.1:${PORTS.api}/v1/coding-assignments/${labs[0]}/threads`,
      {
        method: "POST",
        headers: {
          Cookie: `${learner.session.name}=${learner.session.value}`,
          Origin: WEB_URL,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "Why twice?", content: words }),
      },
    );
    const { data } = (await asked.json()) as { data: { id: string } };
    await academy.signInAsAdmin();
    await page.goto(`${lab(0)}?panel=discussion&thread=${data.id}`);
    await expect(page.getByText(words)).toBeVisible({ timeout: 60_000 });
  });
});
