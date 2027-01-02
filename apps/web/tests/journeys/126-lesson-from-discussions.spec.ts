/**
 * A comment opened from the Discussions page opens its lesson at the course's
 * own address from the first moment. Linked by the course's id, the address changed while
 * the lesson was starting: its video was loaded a second time, with the
 * loader back on screen.
 */
import { API } from "./support/chatFiles";
import { expect, expectVideoToPlay, test } from "./support/test";

test("a lesson opened from Discussions is asked for only at its course's own address, and plays", async ({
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
  await page.getByTitle("Open lesson").first().click();
  await expect(page).toHaveURL(new RegExp(`/learn/${course.slug}/lecture-1`));
  await expect(
    page.getByText("Where does this part begin?").first(),
  ).toBeVisible();
  await expectVideoToPlay(page);
  expect(
    [...new Set(starts)],
    "the lesson is asked for by its course's name",
  ).toEqual([course.slug]);
});

test("a lesson left with Back and opened again with Forward, both while it is still loading, still shows the comment", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("returner");
  await academy.giveCourse(learner, course);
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

  let lessonListArrives = () => {};
  const lessonList = new Promise<void>((done) => (lessonListArrives = done));
  await page.route(
    /\/v1\/courses\/[^/]+\/(overview|curriculum)/u,
    async (route) => {
      await lessonList;
      await route.continue();
    },
  );
  await page.goto("/discussions");
  await page.getByTitle("Open lesson").first().click();
  await expect(page).toHaveURL(/\/learn\/.*lessonId=/u);

  // After a reload the page gone back to has to load its code, here slowly.
  await page.reload();
  await expect(page.getByText(learner.displayName).first()).toBeVisible();
  let discussionsArrive = () => {};
  const discussions = new Promise<void>((done) => (discussionsArrive = done));
  const isDiscussionsPage = (url: URL) =>
    url.pathname.includes("academy-marker");
  await page.route(isDiscussionsPage, async (route) => {
    await discussions;
    await route.continue().catch(() => undefined);
  });
  const asked = page.waitForRequest((request) =>
    isDiscussionsPage(new URL(request.url())),
  );
  await page.evaluate(() => window.history.back());
  await asked;
  lessonListArrives();
  await expect(page.getByText("Lesson 2").first()).toBeVisible();
  // Back is still on its way: the lesson did not take the address back.
  expect(new URL(page.url()).pathname).toBe("/discussions");

  await page.evaluate(() => window.history.forward());
  discussionsArrive();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `/learn/${course.slug}/lecture-1` &&
      !url.searchParams.has("lessonId"),
  );
  await expect(
    page.getByText("Where does this part begin?").first(),
  ).toBeVisible();
});
