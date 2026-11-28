/**
 * Personal notes written in the notes editor. A learner's note that holds a
 * lesson-notes document reads as it was written, with its headings,
 * callouts, toggles, contents links and pictures: on the lesson page, under
 * the video, and in the Discussions page's panel.
 *
 * The notes are staged through the test server as the notes editor posts
 * them (the editor itself is not typed into here). Notion and the CDN are
 * played by the test (`support/notion.ts`): the learner's uploaded picture
 * is answered with a 1×1 PNG, as the stand-in CDN serves only videos.
 */
import { CONTROL_URL } from "./support/ports";
import { serveUploadedPictures } from "./support/notion";
import {
  expect,
  openLesson,
  test,
  type TestCourse,
  type TestLearner,
} from "./support/test";

// ------------------------------------------------------------------ the stage

async function callControl<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${CONTROL_URL}${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
  return (await response.json()) as T;
}

/** A picture the learner uploaded under lesson N (a 1×1 PNG). */
function stageUpload(
  learner: TestLearner,
  course: TestCourse,
  lessonNumber: number,
) {
  return callControl<{ id: string }>("/discussion-attachments", {
    ownerId: learner.userId,
    courseId: course.id,
    lessonId: course.lessons[lessonNumber - 1]!.id,
  });
}

/** The learner posts a note under lesson N, as the notes editor would. */
function stageNote(
  learner: TestLearner,
  course: TestCourse,
  lessonNumber: number,
  note: {
    visibility: "public" | "private";
    doc?: unknown;
    content?: string;
  },
) {
  return callControl<{ id: string }>("/learning-notes", {
    email: learner.email,
    courseId: course.id,
    lessonId: course.lessons[lessonNumber - 1]!.id,
    ...note,
  });
}

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (value: string) => ({
  type: "paragraph",
  content: [text(value)],
});
const steepingHeading = {
  type: "heading",
  level: 2,
  id: "steeping-basics",
  toggle: false,
  content: [text("Steeping basics")],
};

const TEA_POT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>';

/** A note as a Notion page pasted into the notes editor leaves it. */
const TEA_NOTE = (photoId: string) => ({
  schemaVersion: 1,
  blocks: [
    steepingHeading,
    paragraph("Always use fresh water for tea."),
    {
      type: "callout",
      icon: "💡",
      color: "yellow_background",
      gap: 8,
      content: [text("Never boil green tea leaves")],
      children: [],
    },
    {
      type: "toggle",
      summary: [text("What is the right temperature?")],
      open: false,
      children: [paragraph("Eighty degrees for green tea")],
    },
    {
      type: "image",
      svg: TEA_POT_SVG,
      alt: "A small tea pot",
      caption: [],
      width: 0.5,
      align: "left",
    },
    {
      type: "image",
      mediaId: photoId,
      alt: "A photo of the leaves",
      caption: [],
      width: 0.5,
      align: "left",
    },
  ],
});

/** A note with a table of contents over one heading. */
const CONTENTS_NOTE = (words: string) => ({
  schemaVersion: 1,
  blocks: [{ type: "toc" }, steepingHeading, paragraph(words)],
});

// ------------------------------------------------------------------ journeys

test("a note written in the notes editor shows as written, in the lesson and in the discussions workspace", async ({
  page,
  academy,
}) => {
  // The lesson page's first build, the reader's chunk, then the workspace.
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea notes",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("personal_notes");
  await academy.giveCourse(learner, course);
  const photo = await stageUpload(learner, course, 1);
  await stageNote(learner, course, 1, {
    visibility: "public",
    doc: TEA_NOTE(photo.id),
  });
  await serveUploadedPictures(page);

  // Under the lesson's video.
  await openLesson(page, course, 1);
  await expect(
    page.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Never boil green tea leaves")).toBeVisible();
  await expect(
    page.getByRole("img", { name: "A small tea pot" }),
  ).toBeVisible();
  const photoImage = page.getByRole("img", { name: "A photo of the leaves" });
  await photoImage.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      photoImage.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  // The picture is in the note, not again in the files under it.
  await expect(
    page.getByRole("button", { name: "View image leaves.png" }),
  ).toHaveCount(0);

  // What a toggle holds opens when it is clicked.
  await expect(page.getByText("Eighty degrees for green tea")).toBeHidden();
  await page.getByText("What is the right temperature?").click();
  await expect(page.getByText("Eighty degrees for green tea")).toBeVisible();

  // In the Discussions page's panel.
  await page.goto("/discussions/notes");
  await page.getByText("Steeping basics").first().click({ timeout: 60_000 });
  const panel = page.getByRole("complementary", { name: "Discussion details" });
  await expect(
    panel.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    panel.getByRole("img", { name: "A photo of the leaves" }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "View image leaves.png" }),
  ).toHaveCount(0);
});

test("contents links in two notes lead to each note's own heading", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Tea contents",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_contents");
  await academy.giveCourse(learner, course);
  for (const words of ["Warm the pot first.", "Rinse the leaves once."]) {
    await stageNote(learner, course, 1, {
      visibility: "private",
      doc: CONTENTS_NOTE(words),
    });
  }

  await openLesson(page, course, 1);
  const links = page
    .getByRole("navigation", { name: "Contents" })
    .getByRole("link", { name: "Steeping basics" });
  await expect(links).toHaveCount(2, { timeout: 60_000 });
  const [first, second] = [
    await links.nth(0).getAttribute("href"),
    await links.nth(1).getAttribute("href"),
  ];
  expect(first).not.toBe(second);

  // Each link leads to its own note's heading.
  const headingAddresses = await page
    .getByRole("heading", { name: "Steeping basics" })
    .evaluateAll((headings) => headings.map((heading) => `#${heading.id}`));
  expect(headingAddresses.sort()).toEqual([first, second].sort());
});
