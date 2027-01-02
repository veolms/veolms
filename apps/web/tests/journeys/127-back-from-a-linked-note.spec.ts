/**
 * Back from a lesson opened at a note goes back to Discussions, also while
 * that note is still loading. The lesson tidied its own address when the note
 * arrived, or was found to be gone, and the learner was back in the lesson.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test, type Academy } from "./support/test";

const NOTE = "Read this part again";
const OTHER_NOTE = "The part before it";

/**
 * Opens a note's lesson from Discussions and presses Back while the note is
 * held, and lets it arrive (`shows` is then on the lesson) before Discussions.
 */
async function goBackWhileTheNoteLoads(
  page: Page,
  academy: Academy,
  shows: string,
  beforeItArrives?: (noteId: string) => Promise<void>,
  thenForward = false,
) {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("noter");
  await academy.giveCourse(learner, course);
  let note = { id: "" };
  // The newest note is the first row.
  for (const content of [OTHER_NOTE, NOTE]) {
    const written = await page.request.post(`${API}/notes`, {
      data: { courseId: course.id, lessonId: course.lessons[0]!.id, content },
    });
    expect(written.ok(), await written.text()).toBe(true);
    note = ((await written.json()) as { data: { id: string } }).data;
  }

  await page.goto("/discussions/notes");
  const openLesson = page.getByTitle("Open lesson").first();
  await expect(openLesson).toBeVisible();

  let answerArrives = () => {};
  const held = new Promise<void>((done) => (answerArrives = done));
  await page.route(/\/v1\/(.*\/)?(notes|discussions)/u, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  const isDiscussionsPage = (url: URL) =>
    url.pathname.includes("academy-marker");
  let discussionsArrive = () => {};
  const discussions = new Promise<void>((done) => (discussionsArrive = done));
  await page.route(isDiscussionsPage, async (route) => {
    await discussions;
    await route.continue().catch(() => undefined);
  });

  await openLesson.click();
  // The lesson has settled on its own address; the note has not come.
  await expect(page).toHaveURL(
    (url) =>
      url.pathname.startsWith("/learn/") && !url.searchParams.has("lessonId"),
  );
  // After a reload the page gone back to has to load its code, here slowly.
  await page.reload();
  await expect(page.getByText(learner.displayName).first()).toBeVisible();
  const asked = page.waitForRequest((request) =>
    isDiscussionsPage(new URL(request.url())),
  );
  await page.evaluate(() => window.history.back());
  await asked;
  await beforeItArrives?.(note.id);
  const answered = page.waitForResponse((response) =>
    response.url().endsWith(`/v1/notes/${note.id}`),
  );
  answerArrives();
  await answered;
  await expect(page.getByText(shows).first()).toBeVisible();

  if (thenForward) {
    await page.evaluate(() => window.history.forward());
    discussionsArrive();
    await expect(page).toHaveURL(/\/learn\//u);
    await expect(page.getByText(OTHER_NOTE).first()).toBeVisible();
    return;
  }
  discussionsArrive();
  await expect(page).toHaveURL((url) => url.pathname === "/discussions/notes");
  await expect(page.getByPlaceholder("Search your notes...")).toBeVisible();
}

test("Back while a linked note is still loading goes back to Discussions", async ({
  page,
  academy,
}) => {
  await goBackWhileTheNoteLoads(page, academy, NOTE);
});

const GONE = "This note is no longer available.";

async function removeNote(page: Page, noteId: string) {
  const removed = await page.request.delete(`${API}/notes/${noteId}`);
  expect(removed.ok(), await removed.text()).toBe(true);
}

test("Back while a note that was removed is still looked up goes back to Discussions", async ({
  page,
  academy,
}) => {
  await goBackWhileTheNoteLoads(page, academy, GONE, (noteId) =>
    removeNote(page, noteId),
  );
});

test("Back and then Forward while a note that was removed is still looked up shows the lesson's other notes", async ({
  page,
  academy,
}) => {
  await goBackWhileTheNoteLoads(
    page,
    academy,
    GONE,
    (noteId) => removeNote(page, noteId),
    true,
  );
});
