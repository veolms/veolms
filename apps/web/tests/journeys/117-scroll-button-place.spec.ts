/**
 * A lesson page tells its scroll button where to sit (it depends on how
 * much of the video is showing). The button is only there once the page is
 * long, which is often after the place was worked out: it still gets it,
 * and the page itself is never told (that restyled all of a long lesson
 * page, a freeze of its own after each press of the side menu).
 */
import { expect, openLesson, test } from "./support/test";

test.use({ viewport: { width: 1280, height: 1400 } });

test("a scroll button that comes later is told its place, the page never", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Scroll button place",
    pricing: "free",
    lessons: [{ title: "Part 1", video: "ready" }],
  });
  const learner = await academy.signedInLearner("scroll_button_place");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);

  // On a tall window the page is short: no button, and the place has long
  // been worked out by the time the window is made small.
  const button = page.locator(
    'button[aria-controls="courses-main-scrollport"]',
  );
  await page.waitForTimeout(500);
  await expect(button).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 500 });
  await expect(button).toHaveCount(1);
  // Longer than the old wait before the page was told.
  await page.waitForTimeout(500);

  const told = await button.evaluate((element) => {
    const place = "--learning-elastic-scroller-clearance";
    const main = document.getElementById("courses-main-scrollport");
    let box: HTMLElement = element as HTMLElement;
    while (box.parentElement && box.parentElement !== main) {
      box = box.parentElement;
    }
    return {
      button: box.style.getPropertyValue(place),
      page: main?.style.getPropertyValue(place),
    };
  });
  expect(told.button).toMatch(/^\d+px$/u);
  expect(told.page).toBe("");
});
