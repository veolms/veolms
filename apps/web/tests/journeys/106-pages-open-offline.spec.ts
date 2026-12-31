/**
 * A learner's pages open without internet as they last saw them: the course,
 * a lesson with its discussions, Discussions, Progress, notifications and
 * settings. Kept are only their own answers about courses they have; never
 * the pages of staff, nor the price of a course to buy, and nothing is left
 * once the course is taken away or they sign out.
 * Keeping itself is a plugin's: `support/keptPages.ts` stands in for it.
 */
import type { Page, Route } from "@playwright/test";
import type { LearningThreadsListResponse } from "@veolms/contracts";

import { API } from "./support/chatFiles";
import {
  INTERNET,
  keepPagesOnDevice,
  keepUserOnDevice,
  keptAnswers,
} from "./support/keptPages";
import {
  expect,
  openCoursePage,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

const NO_INTERNET = "No internet. Showing what is saved on this device.";
const NEEDS_INTERNET = "This needs the internet";
const WAITING = "No answer yet, still trying";

// Each opens most of the learner's pages, twice.
test.setTimeout(180_000);

const says = (page: Page, text: string | RegExp) =>
  page.getByRole("status").getByText(text);

/** Resolves once an answer with these words in its key is on the device. */
const isKept = (page: Page, ...words: string[]) =>
  expect
    .poll(async () =>
      Object.keys(await keptAnswers(page)).some((key) =>
        words.every((word) => key.includes(word)),
      ),
    )
    .toBe(true);

async function learnerOnTheMove(page: Page, academy: Academy) {
  await keepPagesOnDevice(page.context());
  const course = await academy.createCourse({ title: "Mountain railway" });
  const learner = await academy.signedInLearner("offlinepages");
  await academy.giveCourse(learner, course);
  const lessonId = course.lessons[0]!.id;
  const posted = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "Written before the tunnel",
      },
    },
  );
  expect(posted.ok(), await posted.text()).toBe(true);
  await openLesson(page, course, 1);
  await keepUserOnDevice(page);
  await expect(
    page.getByText("Written before the tunnel").first(),
  ).toBeVisible();
  await isKept(page, "lesson-discussions", lessonId);
  await isKept(page, "enrollments");
  return { course, learner };
}

/** Each page a learner has seen, with words only its answers bring. */
async function seePages(page: Page, course: TestCourse) {
  await openCoursePage(page, course);
  await expect(page.getByText("Your enrollment").first()).toBeVisible();
  await isKept(page, course.slug, "access");
  await page.goto("/discussions");
  await expect(
    page.getByText("Written before the tunnel").first(),
  ).toBeVisible();
  await isKept(page, "discussions-workspace");
  await page.goto("/progress");
  await expect(page.getByText("Nothing yet today")).toBeVisible();
  await isKept(page, "learning-goals", "history");
  await page.goto("/settings/notifications");
  await expect(page.getByText("Saved automatically")).toBeVisible();
  await isKept(page, "notifications", "preferences");
}

test("the pages a learner has seen open without internet, and carry on when it is back", async ({
  page,
  academy,
}) => {
  const { course } = await learnerOnTheMove(page, academy);
  await seePages(page, course);
  await page.route(INTERNET, (route) => route.abort("connectionfailed"));

  await page.goto(`/learn/${course.slug}/lecture-1`);
  await expect(
    page.getByRole("button", { name: /^1\. Lesson 1/u }),
  ).toBeVisible();
  await expect(
    page.getByText("Written before the tunnel").first(),
  ).toBeVisible();
  await expect(says(page, NO_INTERNET)).toBeVisible();

  await page.goto(`/courses/${course.slug}/overview`);
  await expect(page.getByText("Your enrollment").first()).toBeVisible();
  await page.goto("/progress");
  await expect(page.getByText("Nothing yet today")).toBeVisible();
  await page.goto("/settings/notifications");
  await expect(page.getByText("Saved automatically")).toBeVisible();
  await page.goto("/discussions");
  await expect(
    page.getByText("Written before the tunnel").first(),
  ).toBeVisible();
  await expect(says(page, NO_INTERNET)).toBeVisible();

  const lessonId = course.lessons[0]!.id;
  const posted = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "From another device",
      },
    },
  );
  expect(posted.ok(), await posted.text()).toBe(true);
  await page.unroute(INTERNET);
  await expect(says(page, "Back online")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("From another device").first()).toBeVisible();
});

test("a page that is not kept says only that it needs the internet", async ({
  page,
  academy,
}) => {
  await learnerOnTheMove(page, academy);
  const other = await academy.createCourse({ title: "Never opened" });
  // Opened from the device, with no network at all.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "onLine", { get: () => false }),
  );
  await page.route(INTERNET, (route) => route.abort("connectionfailed"));

  for (const path of [
    "/orders",
    `/learn/${other.slug}/lecture-1`,
    `/courses/${other.slug}/overview`,
  ]) {
    await page.goto(path);
    await expect(page.getByText(NEEDS_INTERNET)).toBeVisible();
    await expect(says(page, "No internet.")).toBeVisible();
    await expect(page.getByText(NO_INTERNET)).toHaveCount(0);
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }
});

test("when nothing answers, a kept page shows within seconds and says so", async ({
  page,
  academy,
}) => {
  await learnerOnTheMove(page, academy);
  await page.goto("/discussions");
  await isKept(page, "discussions-workspace");
  const unanswered: Route[] = [];
  await page.route(INTERNET, (route) => void unanswered.push(route));

  await page.goto("/discussions");
  await expect(says(page, WAITING)).toBeVisible();
  await expect(page.getByText("Written before the tunnel").first()).toBeVisible(
    { timeout: 2_000 },
  );

  await page.unroute(INTERNET);
  for (const route of unanswered) await route.continue().catch(() => undefined);
  await expect(says(page, WAITING)).toBeHidden();
  await expect(
    page.getByText("Written before the tunnel").first(),
  ).toBeVisible();
});

test("no price of a course to buy is kept, and a course taken away leaves nothing", async ({
  page,
  academy,
}) => {
  const { course, learner } = await learnerOnTheMove(page, academy);
  const toBuy = await academy.createCourse({ title: "Still to buy" });
  await openCoursePage(page, toBuy);
  await seePages(page, course);
  const kept = await keptAnswers(page);
  expect(Object.keys(kept).filter((key) => key.includes(toBuy.slug))).toEqual(
    [],
  );
  expect(
    Object.keys(kept).filter((key) => /wishlist|orders/u.test(key)),
  ).toEqual([]);

  await academy.takeCourseAway(learner, course);
  // Their courses are asked again as they come back to the tab.
  await page.goto("/courses/enrolled");
  await expect(page.getByRole("heading", { name: "Courses" })).toBeVisible();
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await expect
    .poll(async () =>
      Object.entries(await keptAnswers(page))
        .filter(([key, value]) => (key + value).includes(course.id))
        .map(([key]) => key),
    )
    .toEqual([]);
});

test("signing out leaves nothing of the learner's pages, and staff pages are never kept", async ({
  page,
  academy,
}) => {
  const { learner } = await learnerOnTheMove(page, academy);
  await page
    .getByRole("complementary", { name: "Student navigation" })
    .getByRole("button", {
      name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  await page
    .getByRole("dialog", { name: "Sign out?" })
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(
    page.getByRole("button", { name: /^Login/u }).first(),
  ).toBeVisible();
  await page.waitForTimeout(3_000);
  expect(await keptAnswers(page)).toEqual({});

  await academy.signInAsAdmin();
  for (const path of ["/discussions", "/students", "/orders", "/settings"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await page.waitForTimeout(2_500);
  }
  expect(
    Object.keys(await keptAnswers(page)).filter(
      (key) => !/enrollments|learning-goals|resume-context/u.test(key),
    ),
  ).toEqual([]);
});

test("clearing the saved pages leaves what is not sent yet, and who is signed in", async ({
  page,
  academy,
}) => {
  const { course } = await learnerOnTheMove(page, academy);
  await page.route(INTERNET, (route) => route.abort("connectionfailed"));
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await page.getByRole("textbox", { name: "Write a comment" }).click();
  await page.keyboard.type("Not sent yet");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Waiting for internet").first()).toBeVisible();

  await page.goto("/settings/learning");
  await expect(
    page.getByText("1 thing you did here is not sent yet."),
  ).toBeVisible();
  const clear = page.getByRole("button", { name: "Clear saved pages" });
  await clear.click();
  await expect(clear).toBeDisabled();
  await expect.poll(() => keptAnswers(page)).toEqual({});

  // Still the learner's app, though nothing answers and no page is kept.
  await page.reload();
  await expect(
    page.getByRole("complementary", { name: "Student navigation" }),
  ).toBeVisible();

  await page.unroute(INTERNET);
  await expect
    .poll(
      async () => {
        const answer = await page.request.get(
          `${API}/courses/${course.id}/lessons/${course.lessons[0]!.id}/threads`,
        );
        const { data } = (await answer.json()) as {
          data: LearningThreadsListResponse;
        };
        return data.threads.map((thread) => thread.plainText).sort();
      },
      { timeout: 45_000 },
    )
    .toEqual(["Not sent yet", "Written before the tunnel"]);
  // Said no longer, without leaving the page.
  await expect(page.getByText("not sent yet.")).toHaveCount(0);
});
