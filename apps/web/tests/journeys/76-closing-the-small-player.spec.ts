/**
 * Minimizing a lesson steps back to the page it was opened from, which takes
 * a moment on a slow phone. Closing the small player in that moment used to
 * bring the lesson back instead, and it showed again later on other pages.
 * Closed stays closed. And small stays small: the page loaded again shows it
 * as it was, however it became small.
 */
import type { Page } from "@playwright/test";
import {
  expect,
  expectVideoToPlay,
  openCoursePage,
  openLesson,
  pauseVideo,
  test,
  videoPosition,
} from "./support/test";

test("the small player closed right after minimizing stays closed", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("closer");
  await academy.giveCourse(learner, course);

  // Opened from the course's page, so that minimizing steps back to it.
  await openCoursePage(page, course);
  await page.getByRole("button", { name: "Start Learning" }).first().click();
  // Open and loaded, playing or not: minimizing needs no more than that.
  await expect(
    page.getByRole("button", { name: /elapsed of 0:12/u }),
  ).toBeVisible();

  // The step back arrives late, as it does on a slow phone.
  await page.evaluate(() => {
    const go = window.history.go.bind(window.history);
    window.history.go = (delta) => {
      window.setTimeout(() => go(delta), 1_500);
    };
  });

  await page.getByRole("button", { name: "Minimize" }).click();
  const small = page.locator("[data-learning-mini-player]");
  await expect(small).toBeVisible();
  await small.hover();
  await small.getByRole("button", { name: "Close", exact: true }).click();

  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.slug}/overview`, "u"),
  );
  // Long enough for a player brought back to have appeared.
  await page.waitForTimeout(2_000);
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.slug}/overview`, "u"),
  );
  await expect(page.locator("[data-learning-persistent-player]")).toHaveCount(
    0,
  );
});

test("a small player the browser does not start answers the next press", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("presser");
  await academy.giveCourse(learner, course);
  await openCoursePage(page, course);
  await page.getByRole("button", { name: "Start Learning" }).first().click();
  await expectVideoToPlay(page);
  await pauseVideo(page);
  await page.getByRole("button", { name: "Minimize" }).click();
  const small = page.locator("[data-learning-mini-player]");
  await expect(small).toBeVisible();

  // The browser refuses the first press, as it does when a start is cut
  // short. An error nobody caught fails the test by itself.
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = play;
      document.documentElement.dataset.playRefused = "true";
      return Promise.reject(new DOMException("Cut short", "AbortError"));
    };
  });
  // Its buttons show while the pointer is on it.
  await small.hover();
  const playLesson = small.getByRole("button", { name: "Play lesson" }).first();
  await playLesson.press("Enter");
  await expect(page.locator("html")).toHaveAttribute(
    "data-play-refused",
    "true",
  );
  await playLesson.press("Enter");
  await expect(
    small.getByRole("button", { name: "Pause lesson" }).first(),
  ).toBeVisible();
});

test("a lesson left through the menu is still small after a refresh, playing or paused as it was", async ({
  page,
  academy,
}) => {
  // Three page loads, each with its own wait for the small player.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("refresher");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  // The slowest speed: the short test video is to outlast all of this.
  for (let step = 0; step < 3; step += 1) {
    await page.keyboard.press("Shift+Comma");
  }

  await page.getByRole("link", { name: "Home", exact: true }).click();
  const small = page.locator("[data-learning-mini-player]");
  await expect(small).toBeVisible();
  // Not from its beginning: from where it was, further than its first start.
  await expect
    .poll(() => videoPosition(page), { timeout: 60_000 })
    .toBeGreaterThan(3);
  await small.hover();
  await small.getByRole("button", { name: "Pause lesson" }).first().click();
  await expect(
    small.getByRole("button", { name: "Play lesson" }).first(),
  ).toBeVisible();
  // On a slow computer it is near its end by now: back to where enough is left.
  await page.evaluate(
    () =>
      new Promise((done) => {
        const video = document.querySelector("video")!;
        video.addEventListener("seeked", done, { once: true });
        video.currentTime = 4;
      }),
  );
  const left = await videoPosition(page);

  // A page loaded again takes a while here to get its small player.
  const back = { timeout: 60_000 };
  await page.reload();
  await expect(small).toBeVisible(back);
  await expect(small).toHaveAccessibleName(/Lesson 2/u);
  await expect
    .poll(async () => Math.abs((await videoPosition(page)) - left))
    .toBeLessThan(1);
  // Long enough for a video that starts by itself to have moved.
  await page.waitForTimeout(2_000);
  expect(Math.abs((await videoPosition(page)) - left)).toBeLessThan(1);

  // Still paused: its button offers to play.
  await small.hover();
  await small.getByRole("button", { name: "Play lesson" }).first().click();
  await expect.poll(() => videoPosition(page)).toBeGreaterThan(left + 1);
  await page.reload();
  await expect(small).toBeVisible(back);
  await expect.poll(() => videoPosition(page)).toBeGreaterThan(left + 1);

  // Closed is closed, also after a refresh.
  await small.hover();
  await small.getByRole("button", { name: "Close", exact: true }).click();
  await expect(small).toHaveCount(0);
  await page.reload();
  await expectNoSmallPlayerToCome(page);
});

test("a lesson without a video leaves no small player behind", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [{ title: "Only words", video: "none" }],
  });
  const learner = await academy.signedInLearner("reader");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expect(page.getByText("This lesson has no video.")).toBeVisible();

  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(/\/$/u);
  // Long enough for a small player to have appeared.
  await page.waitForTimeout(1_500);
  await expect(page.locator("[data-learning-mini-player]")).toHaveCount(0);
});

test("after signing out, a refresh does not bring the small player back", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("leaver");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  const small = page.locator("[data-learning-mini-player]");
  await expect(small).toBeVisible();

  await page.goto("/logout");
  await expect(page).toHaveURL(/\/$/u);
  await page.reload();
  await expectNoSmallPlayerToCome(page);
});

test("the next lesson asks for a login after signing out", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("signed_out_next");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  const small = page.locator("[data-learning-mini-player]");
  await expect(small).toBeVisible();
  // Brought back by a refresh, it has no lesson page behind it.
  await page.reload();
  await expect(small).toBeVisible({ timeout: 60_000 });

  await page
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
    page.getByRole("button", { name: /^Login, help and more/u }),
  ).toBeVisible();

  await small.hover();
  await small.getByRole("button", { name: "Next lesson" }).click();
  await expect(
    small.getByRole("heading", { name: "Log in to dive in" }),
  ).toBeVisible();
  await expect(small).toHaveAccessibleName(/Lesson 3/u);
  await small.getByRole("button", { name: "Log in" }).click();
  await expect(
    page.getByRole("dialog").getByRole("textbox", { name: "Email" }),
  ).toBeVisible();
  await page.goto("/");
  await expectNoSmallPlayerToCome(page);
});

/**
 * The page just loaded gets no small player. One can take a long while to
 * come here, longer than a test can wait for nothing, so it is asked whether
 * the page has kept one.
 */
async function expectNoSmallPlayerToCome(page: Page) {
  await expect(
    page.getByRole("link", { name: "Home", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("veolms-learning-mini-player"),
    ),
  ).toBeNull();
  await expect(page.locator("[data-learning-mini-player]")).toHaveCount(0);
}
