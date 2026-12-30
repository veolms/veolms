/**
 * A built lesson page is drawn before its program has started, and on a slow
 * phone or laptop it stands like that for seconds. A press on a lesson in the
 * list used to be lost then. A lesson is a link, so the browser opens it.
 *
 * The development server these tests run on draws nothing before its program.
 * So the lesson page is saved here as the app drew it, and served once
 * without any program: every press on it is the browser's own.
 */
import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

test("a lesson pressed in the list before the page's program has started still opens", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("early"), course);
  await openLesson(page, course, 1);
  const second = page
    .getByRole("complementary", { name: "Course curriculum" })
    .getByRole("link", { name: /^2\. /u });
  await expect(second).toBeVisible();

  const drawn = await page.evaluate(() => {
    const copy = document.documentElement.cloneNode(true) as HTMLElement;
    for (const program of copy.querySelectorAll(
      "script, link[rel=modulepreload]",
    )) {
      program.remove();
    }
    return `<!doctype html>${copy.outerHTML}`;
  });
  await page.route(
    page.url(),
    (route) => route.fulfill({ contentType: "text/html", body: drawn }),
    { times: 1 },
  );
  await page.reload();
  // No program is running in this page.
  expect(await page.evaluate(() => document.scripts.length)).toBe(0);

  await second.click();
  await expect(page).toHaveURL(
    new RegExp(`/learn/${course.slug}/lecture-2$`, "u"),
  );
  await expectVideoToPlay(page);
});
