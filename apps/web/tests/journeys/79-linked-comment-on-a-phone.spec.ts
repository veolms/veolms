/**
 * A link to a comment (from a mention or a reply) opens the lesson on a phone
 * with the comment in view, and scrolls no further than that takes: a comment
 * already in sight leaves the page where it was, title and all.
 */
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("a short comment opened from its link does not scroll the lesson", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("linked_comment");
  await academy.giveCourse(learner, course);
  const lessonId = course.lessons[0]!.id;
  const created = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "A short comment to come back to",
      },
    },
  );
  expect(created.ok(), await created.text()).toBe(true);
  const { data } = (await created.json()) as { data: { id: string } };

  await page.goto(
    `/learn/${course.slug}?lessonId=${lessonId}&thread=${data.id}&focus=comment`,
  );

  const comment = page.getByText("A short comment to come back to");
  await expect(comment).toBeInViewport();
  // Long enough for a scroll to have started and finished.
  await page.waitForTimeout(3_000);
  await expect(comment).toBeInViewport();

  const player = page.getByRole("region", { name: /^Lesson video player/u });
  const video = await player.boundingBox();
  const title = await page
    .getByRole("heading", { level: 1 })
    .first()
    .boundingBox();
  if (!video || !title) throw new Error("The lesson page is not drawn");
  expect(title.y).toBeGreaterThanOrEqual(video.y + video.height - 1);
});
