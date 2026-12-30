/**
 * Minimizing a lesson steps back to the page it was opened from, which takes
 * a moment on a slow phone. Closing the small player in that moment used to
 * bring the lesson back instead, and it showed again later on other pages.
 * Closed stays closed.
 */
import {
  expect,
  expectVideoToPlay,
  openCoursePage,
  pauseVideo,
  test,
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
