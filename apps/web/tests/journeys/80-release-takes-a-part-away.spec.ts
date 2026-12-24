/**
 * After a release, an old tab asks for a part it has not loaded yet (the emoji
 * picker) and its file is gone. The whole page used to become "A new version
 * is available" and reload, with the reply being written. The part says so in
 * its own box now, the page stays, and the reply is still there after the
 * reload it asks for.
 *
 * The file is refused by the browser's own request, as a deleted one is.
 */
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

type Marked = Window & { sameDocument?: boolean };

test("a reply being written survives an emoji picker that is gone", async ({
  page,
  academy,
}) => {
  await page.route(/emoji-picker-react/u, (route) => route.abort());
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("replier");
  await academy.giveCourse(learner, course);
  const lessonId = course.lessons[0]!.id;
  const created = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "Answer me",
      },
    },
  );
  expect(created.ok(), await created.text()).toBe(true);
  const { data } = (await created.json()) as { data: { id: string } };

  await page.goto(
    `/learn/${course.slug}?lessonId=${lessonId}&thread=${data.id}&focus=comment`,
  );
  const reply = page.getByRole("textbox", { name: /^Reply to /u });
  await reply.click();
  await page.keyboard.type("Half a reply");
  await page.evaluate(() => {
    (window as Marked).sameDocument = true;
  });

  await page.getByRole("button", { name: "Insert emoji" }).last().click();

  await expect(page.getByRole("alert")).toContainText("could not be loaded");
  expect(
    await page.evaluate(() => (window as Marked).sameDocument === true),
  ).toBe(true);
  await expect(reply).toContainText("Half a reply");

  // The reload the notice asks for keeps the reply too.
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: /^Reply to /u }),
  ).toContainText("Half a reply");
});
