/**
 * On a phone the Lessons drawer jumps to the lesson being watched as it
 * opens. That is not the learner scrolling the page: once the drawer is
 * closed, the menu and the comment box at the foot of the page are there.
 */
import { expect, openLesson, test } from "./support/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("the menu and the comment box are there after the lessons were looked at", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Keeps the menu",
    pricing: "free",
    lessons: Array.from({ length: 30 }, (_, index) => ({
      title: `Part ${index + 1}`,
      video: index === 19 ? ("ready" as const) : ("none" as const),
    })),
  });
  const learner = await academy.signedInLearner("keeps_the_menu");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 20);

  const menu = page.getByRole("navigation", { name: /mobile navigation$/u });
  const commentBox = page.getByTestId("mobile-discussion-composer");
  await expect(menu).toBeInViewport();
  await expect(commentBox).toBeInViewport();

  await page.getByRole("button", { name: /^Open course lessons for/u }).tap();
  const lessons = page.locator('[aria-label="Course lessons"][data-open]');
  await expect(
    lessons.getByRole("button", { name: /Part 20/u }).first(),
  ).toBeInViewport();
  // The drawer has jumped to the lesson, and the page has seen it.
  await page.waitForTimeout(1500);

  await page.goBack();
  await expect(lessons).toHaveCount(0);
  await expect(menu).toBeInViewport();
  await expect(commentBox).toBeInViewport();
});
