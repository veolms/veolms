/**
 * Coding practice on a computer two learners share, and a learner who leaves
 * while the tests of a submit still run.
 *
 * What this device keeps of a question (the code, the opened hints, the
 * timer) belongs to the learner who made it: the next one to sign in starts
 * from the question's own code. The timer leaves out a long time away from
 * the tab. Leaving stops the run, and a stopped run says
 * nothing about the code: it is not recorded as a failed try.
 */
import type { Page } from "@playwright/test";
import { CONTROL_URL } from "./support/ports";
import {
  type Academy,
  expect,
  openSecondBrowser,
  test,
  type TestLearner,
} from "./support/test";

const FIRST_LEARNERS_CODE = "return n + n; // the first learner's";
/** Right, but each of the two tests takes 1.6 of the 2 seconds it may. */
const SLOW_ANSWER =
  "function double(n) {\n  const end = Date.now() + 1600;\n  while (Date.now() < end);\n  return n * 2;\n}\n";

/** A free course with one question on its first lesson. */
async function createQuestion(academy: Academy) {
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
      hints: [{ id: "hint-1", body: "Add the number to itself." }],
    }),
  });
  if (!response.ok) throw new Error(`Lab setup: ${await response.text()}`);
  const { assignmentId } = (await response.json()) as { assignmentId: string };
  return {
    course,
    assignmentId,
    path: `/practice/${course.slug}/${assignmentId}`,
  };
}

const editor = (page: Page) =>
  page.getByRole("textbox", { name: "Code editor, index.js" });

async function openQuestion(page: Page, path: string) {
  await page.goto(path);
  await expect(editor(page)).toContainText("function double", {
    timeout: 90_000,
  });
}

async function writeCode(page: Page, code: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(code);
}

/** The code reached the learner's account. */
const draftSaved = (page: Page) =>
  page.waitForResponse(
    (reply) =>
      reply.request().method() === "PUT" && reply.url().endsWith("/draft"),
  );

const navigation = (page: Page) =>
  page.getByRole("complementary", { name: "Student navigation" });

const profileButton = (page: Page, learner: TestLearner) =>
  navigation(page).getByRole("button", {
    name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
  });

async function signOut(page: Page, learner: TestLearner) {
  await page.goto("/");
  await profileButton(page, learner).click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  await page
    .getByRole("dialog", { name: "Sign out?" })
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(
    navigation(page).getByRole("button", { name: /^Login/u }),
  ).toBeVisible();
}

test("the next learner on a shared computer gets none of the last one's work, and it is all there when that one returns", async ({
  page,
  academy,
  browser,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const first = await academy.signedInLearner("sharedfirst");
  const second = await academy.createLearner("sharedsecond");
  await academy.giveCourse(first, course);
  await academy.giveCourse(second, course);
  const hint = page.getByRole("button", { name: "Hint 1" });

  await test.step("the first learner writes code, opens a hint and signs out", async () => {
    await openQuestion(page, path);
    await hint.click();
    await expect(page.getByText("Add the number to itself.")).toBeVisible();
    const saved = draftSaved(page);
    await writeCode(page, `function double(n) {\n  ${FIRST_LEARNERS_CODE}\n}`);
    expect((await saved).ok()).toBe(true);
    await signOut(page, first);
  });

  await test.step("the second learner starts from the question's own code", async () => {
    await academy.signInAs(second);
    await openQuestion(page, path);
    await expect(editor(page)).toContainText("return 1;");
    await expect(
      page.getByRole("button", { name: /^Timer 0:00, not started/u }),
    ).toBeVisible();
    await expect(hint).toHaveAttribute("aria-expanded", "false");
  });

  await test.step("and nothing is saved to the second learner's account", async () => {
    // Longer than the wait before code goes to the server (4 seconds).
    await page.waitForTimeout(6_000);
    const phone = await openSecondBrowser(
      browser,
      await academy.onAnotherDevice(second),
    );
    await openQuestion(phone.page, path);
    await expect(editor(phone.page)).toContainText("return 1;");
    await phone.context.close();
  });

  await test.step("the first learner comes back to all of it", async () => {
    await signOut(page, second);
    await academy.signInAs(await academy.onAnotherDevice(first));
    await openQuestion(page, path);
    await expect(editor(page)).toContainText(FIRST_LEARNERS_CODE);
    await expect(
      page.getByRole("button", { name: /^Timer .*Options$/u }),
    ).toBeVisible();
    await expect(hint).toHaveAttribute("aria-expanded", "true");
  });
});

test("ten minutes in another tab are not counted as time on the question", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("awaytab");
  await academy.giveCourse(learner, course);
  await page.clock.install();
  await openQuestion(page, path);
  await writeCode(page, "function double(n) {\n  return n + 1;\n}");
  const timer = page.getByRole("button", { name: /^Timer .*Options$/u });
  await expect(timer).toBeVisible();

  const show = (state: "hidden" | "visible") =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => value,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await show("hidden");
  await page.clock.runFor("10:00");
  await show("visible");
  await page.clock.runFor(2_000);
  await expect(timer).toHaveAccessibleName(/^Timer 0:/u);
});

test("code this browser kept without saying whose it was is shown to nobody", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, assignmentId, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("olddraft");
  await academy.giveCourse(learner, course);
  await page.goto("/");
  // As the site kept it before December 2026.
  await page.evaluate(
    ([key, content]) =>
      localStorage.setItem(
        key!,
        JSON.stringify({
          versionId: "00000000-0000-4000-8000-000000000000",
          files: [{ path: "index.js", content }],
          savedAt: Date.now() + 60_000,
        }),
      ),
    [
      `veolms:coding-draft:${assignmentId}`,
      "function double(n) {\n  return n * 7;\n}",
    ],
  );
  await openQuestion(page, path);
  await expect(editor(page)).toContainText("return 1;");
});

test("a question left open in another tab shows the next learner none of the last one's code", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const first = await academy.signedInLearner("tabfirst");
  const second = await academy.createLearner("tabsecond");
  await academy.giveCourse(first, course);
  await academy.giveCourse(second, course);

  await openQuestion(page, path);
  const saved = draftSaved(page);
  await writeCode(page, `function double(n) {\n  ${FIRST_LEARNERS_CODE}\n}`);
  expect((await saved).ok()).toBe(true);
  // Opened again: this tab now holds the code as their account has it.
  await openQuestion(page, path);
  await expect(editor(page)).toContainText(FIRST_LEARNERS_CODE);

  const otherTab = await page.context().newPage();
  await signOut(otherTab, first);
  await expect(editor(page)).toHaveCount(0);
  await academy.signInAs(second);
  await otherTab.goto("/");
  await expect(profileButton(otherTab, second)).toBeVisible();

  // The first tab goes back to the question by itself, as the new learner.
  await expect(editor(page)).toContainText("return 1;", { timeout: 60_000 });
});

test("leaving while the tests of a submit run does not record a failed try", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("leavesearly");
  await academy.giveCourse(learner, course);
  const submits: unknown[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/coding-assignments\/[^/]+\/submissions$/u.test(request.url())
    )
      submits.push(request.postDataJSON());
  });

  await openQuestion(page, path);
  await writeCode(page, SLOW_ANSWER);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Running all tests." }),
  ).toBeAttached();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
  // Longer than the whole run would have taken.
  await page.waitForTimeout(5_000);
  expect(submits).toEqual([]);

  // The code is kept, no try is counted, and the same code can be submitted.
  await openQuestion(page, path);
  await expect(editor(page)).toContainText("return n * 2;");
  await page.getByRole("tab", { name: "Submissions" }).click();
  await expect(page.getByText("No submissions yet.")).toBeVisible();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByText("2 / 2 tests passed")).toBeVisible({
    timeout: 60_000,
  });
  expect(submits).toHaveLength(1);
});

/**
 * The server cannot be reached to save code: only this browser keeps it.
 * Refused in the page, because a save sent while a page closes goes past
 * `page.route`.
 */
const refuseDrafts = (page: Page) =>
  page.addInitScript(() => {
    const send = window.fetch;
    window.fetch = (input, init) => {
      const request = new Request(input, init);
      return request.method === "PUT" && request.url.endsWith("/draft")
        ? Promise.reject(new TypeError("Failed to fetch"))
        : send(input, init);
    };
  });

test("the next learner's questions never push out work only this computer has", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, assignmentId, path } = await createQuestion(academy);
  const first = await academy.signedInLearner("keepsfirst");
  const second = await academy.createLearner("keepssecond");
  await academy.giveCourse(first, course);
  await academy.giveCourse(second, course);
  await refuseDrafts(page);

  await openQuestion(page, path);
  await writeCode(page, `function double(n) {\n  ${FIRST_LEARNERS_CODE}\n}`);
  await expect(page.getByText("Saved on this device")).toBeVisible();
  // The first learner has since worked on 29 more: all the room one gets.
  await page.evaluate((id) => {
    const index = JSON.parse(localStorage.getItem("veolms:coding-drafts")!) as {
      id: string;
      size: number;
    }[];
    const mine = index.find((entry) => entry.id.endsWith(id))!;
    const others = Array.from({ length: 29 }, (_, n) => ({
      id: mine.id.replace(id, `question-${n}`),
      size: 100,
    }));
    localStorage.setItem(
      "veolms:coding-drafts",
      JSON.stringify([...others, mine]),
    );
  }, assignmentId);
  await signOut(page, first);

  await academy.signInAs(second);
  await openQuestion(page, path);
  await writeCode(page, "function double(n) {\n  return n * 5;\n}");
  await expect(page.getByText("Saved on this device")).toBeVisible();
  await signOut(page, second);

  await academy.signInAs(await academy.onAnotherDevice(first));
  await openQuestion(page, path);
  await expect(editor(page)).toContainText(FIRST_LEARNERS_CODE);
});

test("code typed just before leaving is kept when the server cannot be reached", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("typesandleaves");
  await academy.giveCourse(learner, course);
  await refuseDrafts(page);

  await openQuestion(page, path);
  await writeCode(page, "function double(n) {\n  return n * 2; // last\n}");
  // At once: a normal click first waits longer than the page needs to save.
  await page
    .getByRole("button", { name: "Back", exact: true })
    .dispatchEvent("click");
  await expect(editor(page)).toHaveCount(0);

  await openQuestion(page, path);
  await expect(editor(page)).toContainText("return n * 2; // last");
});

test("code kept through an update of the question is not asked about again", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("keepsmycode");
  await academy.giveCourse(learner, course);
  await refuseDrafts(page);
  const updated = page.getByText("This exercise was updated.");

  await openQuestion(page, path);
  await writeCode(page, "function double(n) {\n  return n; // mine\n}");
  // Longer than the wait before code is kept on this device.
  await page.waitForTimeout(1_000);
  await page.goto("/");
  // As if it was written before the teacher changed the question.
  await page.evaluate(() => {
    for (const name of Object.keys(localStorage)) {
      const kept = localStorage.getItem(name)!;
      if (kept.includes("// mine"))
        localStorage.setItem(
          name,
          JSON.stringify({ ...JSON.parse(kept), versionId: "an-older-one" }),
        );
    }
  });

  await openQuestion(page, path);
  await expect(updated).toBeVisible();
  await page.getByRole("button", { name: "Keep my code" }).click();
  await expect(updated).toHaveCount(0);

  await openQuestion(page, path);
  await expect(editor(page)).toContainText("// mine");
  await expect(updated).toHaveCount(0);
});

test("a late answer to an earlier save never puts older code over newer code", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("lateanswer");
  await academy.giveCourse(learner, course);
  // The first save works. The second reaches the server and its answer waits;
  // later ones fail.
  await page.addInitScript(() => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "PUT" || !request.url.endsWith("/draft"))
        return send(input, init);
      const saves = Number(sessionStorage.getItem("saves") ?? 0) + 1;
      sessionStorage.setItem("saves", String(saves));
      if (saves > 2) throw new TypeError("Failed to fetch");
      const reply = await send(input, init);
      if (saves === 2)
        await new Promise((go) => window.addEventListener("late-answer", go));
      return reply;
    };
  });

  await openQuestion(page, path);
  const saved = draftSaved(page);
  await writeCode(page, "function double(n) {\n  return 0; // first\n}");
  expect((await saved).ok()).toBe(true);
  await openQuestion(page, path);
  await expect(editor(page)).toContainText("// first");
  const reached = draftSaved(page);
  await writeCode(page, "function double(n) {\n  return n; // older\n}");
  expect((await reached).ok()).toBe(true);
  // Left and opened again without a reload, so the first answer still counts.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole("link", { name: /: Double it$/u }).click();
  await expect(editor(page)).toContainText("// older");
  await writeCode(page, "function double(n) {\n  return n * 2; // newer\n}");
  // Longer than the wait before code is kept on this device.
  await page.waitForTimeout(1_000);
  await page.evaluate(() => window.dispatchEvent(new Event("late-answer")));
  await page.waitForTimeout(1_000);

  await openQuestion(page, path);
  await expect(editor(page)).toContainText("// newer");
});

test("the newest code comes back from the server when this browser is full", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("fullbrowser");
  await academy.giveCourse(learner, course);

  await openQuestion(page, path);
  const older = draftSaved(page);
  await writeCode(page, "function double(n) {\n  return n; // older\n}");
  expect((await older).ok()).toBe(true);
  // Longer than the wait before code is kept on this device.
  await page.waitForTimeout(1_000);
  await page.evaluate(() => {
    for (let size = 1_000_000, n = 0; size >= 1; n += 1) {
      try {
        localStorage.setItem(`filler-${n}`, "x".repeat(size));
      } catch {
        size = Math.floor(size / 2);
      }
    }
  });
  const newer = draftSaved(page);
  await writeCode(
    page,
    `function double(n) {\n  return n * 2; // newer\n}\n// ${"long ".repeat(400)}`,
  );
  expect((await newer).ok()).toBe(true);
  await page.waitForTimeout(1_000);

  await openQuestion(page, path);
  await expect(editor(page)).toContainText("// newer");
});

/** The answers of coding questions this page sends. */
function sentAnswers(page: Page) {
  const sent: { activeSeconds?: number; files: { content: string }[] }[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/coding-assignments\/[^/]+\/submissions$/u.test(request.url())
    )
      sent.push(request.postDataJSON() as (typeof sent)[number]);
  });
  return sent;
}

test("an answer sent again and again without internet counts as one try", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("pressesagain");
  await academy.giveCourse(learner, course);
  const submits = sentAnswers(page);
  await openQuestion(page, path);
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  const waits = page.getByText("will be sent when you are back online");

  await page.context().setOffline(true);
  await writeCode(page, "function double(n) {\n  return n;\n}");
  await submit.click();
  await expect(waits.first()).toBeVisible({ timeout: 60_000 });
  // As if this first answer had taken ten minutes.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) =>
      name.startsWith("veolms:coding-submit:"),
    )!;
    const kept = JSON.parse(localStorage.getItem(key)!) as object;
    localStorage.setItem(key, JSON.stringify({ ...kept, activeSeconds: 600 }));
  });
  await submit.click();
  await expect(submit).toBeEnabled({ timeout: 60_000 });
  await writeCode(page, "function double(n) {\n  return n * 2;\n}");
  await submit.click();
  await expect(page.getByText("Passed on this device.").first()).toBeVisible({
    timeout: 60_000,
  });

  await page.context().setOffline(false);
  await expect.poll(() => submits.length, { timeout: 60_000 }).toBe(1);
  // The older ones do not follow the newest.
  await page.waitForTimeout(3_000);
  expect(submits).toHaveLength(1);
  // The coding time of the ones it replaced goes with it.
  expect(submits[0]!.activeSeconds).toBeGreaterThanOrEqual(600);
  await openQuestion(page, path);
  await page.getByRole("tab", { name: "Submissions" }).click();
  await expect(page.getByText(/^\d\/2$/u)).toHaveText(["2/2"]);
});

test("an answer sent later from another page leaves the newer code in its place", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("wroteon");
  await academy.giveCourse(learner, course);
  await openQuestion(page, path);

  // Only answers are refused: the code itself is still saved.
  const answers = /\/coding-assignments\/[^/]+\/submissions$/u;
  await page.route(answers, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 503, json: {} })
      : route.fallback(),
  );
  await writeCode(page, "function double(n) {\n  return n * 2; // sent\n}");
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByText("Passed on this device.").first()).toBeVisible({
    timeout: 60_000,
  });
  const saved = draftSaved(page);
  await writeCode(page, "function double(n) {\n  return n + n; // newer\n}");
  expect((await saved).ok()).toBe(true);

  await page.goto("/");
  const submits = sentAnswers(page);
  const savedAgain = draftSaved(page);
  await page.unroute(answers);
  await expect.poll(() => submits.length, { timeout: 90_000 }).toBe(1);
  expect(submits[0]!.files[0]!.content).toContain("// sent");
  expect((await savedAgain).ok()).toBe(true);

  await openQuestion(page, path);
  await expect(editor(page)).toContainText("// newer");
  await page.getByRole("tab", { name: "Submissions" }).click();
  await expect(page.getByText(/^\d\/2$/u)).toHaveText(["2/2"]);
});

test("an answer that passed without internet is not lost to a later one that fails", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, path } = await createQuestion(academy);
  const learner = await academy.signedInLearner("breaksitagain");
  await academy.giveCourse(learner, course);
  const submits = sentAnswers(page);
  await openQuestion(page, path);
  const submit = page.getByRole("button", { name: "Submit", exact: true });

  await page.context().setOffline(true);
  await writeCode(page, "function double(n) {\n  return n * 2; // right\n}");
  await submit.click();
  await expect(page.getByText("Passed on this device.").first()).toBeVisible({
    timeout: 60_000,
  });
  await writeCode(page, "function double(n) {\n  return n; // broken\n}");
  await submit.click();
  await expect(
    page.getByText("Your earlier answer passed on this device.").first(),
  ).toBeVisible({ timeout: 60_000 });

  await page.context().setOffline(false);
  await expect.poll(() => submits.length, { timeout: 60_000 }).toBe(1);
  expect(submits[0]!.files[0]!.content).toContain("// right");
  // The earlier one counts; the result on the screen stays the newer code's.
  await expect(
    page.getByText("Your earlier answer passed, so this one is solved."),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page
      .getByRole("tabpanel", { name: "Result", exact: true })
      .getByRole("heading", { name: "Wrong Answer", exact: true }),
  ).toBeVisible();
  for (const words of [
    "All 2 tests passed",
    "Accepted",
    "Not sent yet",
    "Sending…",
  ])
    await expect(page.getByText(words)).toHaveCount(0);
  await page.waitForTimeout(3_000);
  expect(submits).toHaveLength(1);

  // Solved, and the newer code is still what the learner typed last.
  await openQuestion(page, path);
  await expect(editor(page)).toContainText("// broken");
  await page.getByRole("tab", { name: "Submissions" }).click();
  await expect(page.getByText(/^\d\/2$/u)).toHaveText(["2/2"]);
});
