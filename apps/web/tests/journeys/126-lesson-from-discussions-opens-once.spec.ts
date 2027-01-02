/**
 * A comment opened from the Discussions page opens its lesson once, at the
 * course's own address. Linked by the course's id, the address changed while
 * the lesson was starting: its video was loaded a second time, with the
 * loader back on screen.
 */
import { API } from "./support/chatFiles";
import { expect, expectVideoToPlay, test } from "./support/test";

test("a lesson opened from Discussions starts once and plays", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("reader"), course);
  const lessonId = course.lessons[0]!.id;
  const posted = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "Where does this part begin?",
      },
    },
  );
  expect(posted.ok(), await posted.text()).toBe(true);

  const starts: string[] = [];
  page.on("request", (request) => {
    const asked =
      /\/courses\/([^/]+)\/lessons\/[^/]+\/playback-bootstrap/u.exec(
        request.url(),
      );
    if (asked) starts.push(decodeURIComponent(asked[1]!));
  });

  await page.goto("/discussions");
  // The whole row is one link, without words of its own.
  await page.locator('a[href*="focus=comment"]').first().click();
  await expect(page).toHaveURL(new RegExp(`/learn/${course.slug}/lecture-1`));
  await expect(
    page.getByText("Where does this part begin?").first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Play lesson" }).first().click();
  await expectVideoToPlay(page);
  expect(
    [...new Set(starts)],
    "the lesson is asked for by its course's name",
  ).toEqual([course.slug]);
});
