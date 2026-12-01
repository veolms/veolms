/**
 * Personal notes written in the notes editor. A learner's note that holds a
 * lesson-notes document reads as it was written, with its headings,
 * callouts, toggles, contents links and pictures: on the lesson page, under
 * the video, and in the Discussions page's panel. The composer's Note kind
 * writes in that editor: a Notion page pasted there keeps its pictures,
 * before and after it is posted, up to the 20 a note holds; a photo pasted
 * while a note is edited shows as soon as it is saved, in the lesson and in
 * the Discussions page's panel; a note the server
 * refuses stays in the box; a note written before in Markdown keeps the
 * Markdown box. In the panel an edit that only colours words is saved, and
 * Escape in the colour menu closes the menu, not the edit. A lesson-panel
 * edit the server refuses stays in the editor with the server's reason.
 *
 * Some notes are staged through the test server as the notes editor posts
 * them. Notion and the CDN are played by the test (`support/notion.ts`):
 * the learner's uploaded picture is answered with a 1×1 PNG, as the
 * stand-in CDN serves only videos.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL, PORTS, WEB_URL } from "./support/ports";
import {
  answerNoteImageImports,
  notionBlock,
  notionPayload,
  pasteFromNotion,
  richText,
  serveUploadedPictures,
} from "./support/notion";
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

/** A learner's uploaded picture, as the API describes it. */
interface UploadedPicture {
  id: string;
  kind: "image";
  fileName: string;
  fileUrl: string;
  mimeType: string;
  fileSize: number;
  width: number;
  height: number;
}

/** A picture the learner uploaded under lesson N (a 1×1 PNG). */
function stageUpload(
  learner: TestLearner,
  course: TestCourse,
  lessonNumber: number,
) {
  return callControl<UploadedPicture>("/discussion-attachments", {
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

// ------------------------------------------------------------ Notion's pages

const POT_BLOCK = "5a1e0000-0000-4000-a000-0000000000a1";
const PHOTO_BLOCK = "5a1e0000-0000-4000-a000-0000000000a2";
const PICTURE_SVG = TEA_POT_SVG;

/** A Notion picture block: its file in Notion, its caption the alt text. */
const notionPicture = (id: string, fileName: string, caption: string) => {
  const source = `attachment:cb1e59f1-7d3a-40b6-b3af-${id.slice(-12)}:${fileName}`;
  return notionBlock("image", {
    id,
    properties: {
      source: [[source]],
      title: [[fileName]],
      caption: richText(caption),
    },
    format: { display_source: source, block_alignment: "left" },
  });
};

/** A made-up Notion page: a heading, text, a callout, an SVG and a photo. */
const TEA_PAGE = notionPayload([
  notionBlock("sub_header", {
    properties: { title: richText("Steeping basics") },
  }),
  notionBlock("text", {
    properties: { title: richText("Always use fresh water for tea.") },
  }),
  notionBlock("callout", {
    properties: { title: richText("Never boil green tea leaves") },
    format: { page_icon: "💡", block_color: "yellow_background" },
  }),
  notionPicture(POT_BLOCK, "tea-pot.svg", "A small tea pot"),
  notionPicture(PHOTO_BLOCK, "leaves.png", "A photo of the leaves"),
]);

/** A page of 21 photos, one more than a note holds. */
const PHOTO_BLOCKS = Array.from(
  { length: 21 },
  (_, index) =>
    `5a1e0000-0000-4000-b000-${String(index + 1).padStart(12, "0")}`,
);
const TWENTY_ONE_PHOTOS_PAGE = notionPayload(
  PHOTO_BLOCKS.map((id, index) =>
    notionPicture(id, `photo-${index + 1}.png`, `Photo ${index + 1}`),
  ),
);

/** A page of one photo. */
const ONE_PHOTO_PAGE = notionPayload([
  notionPicture(PHOTO_BLOCK, "leaves.png", "A photo of the leaves"),
]);

/** A heading and one paragraph, no pictures. */
const SHORT_PAGE = notionPayload([
  notionBlock("sub_header", {
    properties: { title: richText("Steeping basics") },
  }),
  notionBlock("text", {
    properties: { title: richText("Warm the pot first.") },
  }),
]);

/**
 * The import route's answer for a photo: the learner's upload, at an
 * address the stand-in CDN (`serveUploadedPictures`) answers, as the API
 * gives a signed CDN address for it.
 */
const imported = (photo: UploadedPicture) => ({
  kind: "media",
  mediaId: photo.id,
  attachment: {
    ...photo,
    fileUrl: `http://127.0.0.1:${PORTS.cdn}/protected/discussion-uploads/${photo.id}.png`,
  },
});

// ---------------------------------------------------------------- the composer

/** Opens the lesson's composer and picks Note as what is posted. */
async function chooseNote(page: Page) {
  await page
    .getByRole("button", { name: "Open discussion composer" })
    .click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Post options" }).click();
  await page.getByRole("radio", { name: /Note/u }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("radio", { name: /Note/u })).toHaveCount(0);
}

/**
 * The API refuses the next note posted (`POST /v1/notes`, its CORS
 * preflight answered here too) with `status`, `code` and `message`, in its
 * error envelope. Every later request goes through.
 */
async function refuseNextNote(
  page: Page,
  status: number,
  code: string,
  message: string,
) {
  let refused = false;
  await page.route("**/v1/notes", async (route) => {
    const request = route.request();
    const method = request.method();
    if (refused || (method !== "POST" && method !== "OPTIONS")) {
      await route.fallback();
      return;
    }
    const cors = {
      "Access-Control-Allow-Origin": WEB_URL,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        request.headers()["access-control-request-headers"] ?? "*",
    };
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    refused = true;
    await route.fulfill({
      status,
      headers: { ...cors, "Content-Type": "application/json" },
      body: JSON.stringify({
        success: false,
        statusCode: status,
        error: { code, message },
      }),
    });
  });
}

/**
 * The API refuses the next note edit (`PATCH /v1/notes/:id`, its CORS
 * preflight answered here too) with `status`, `code` and `message`, in its
 * error envelope. Every other request, and every later edit, goes through.
 */
async function refuseNextNoteEdit(
  page: Page,
  status: number,
  code: string,
  message: string,
) {
  let refused = false;
  await page.route("**/v1/notes/*", async (route) => {
    const request = route.request();
    const method = request.method();
    const isEdit =
      method === "PATCH" ||
      (method === "OPTIONS" &&
        request.headers()["access-control-request-method"] === "PATCH");
    if (refused || !isEdit) {
      await route.fallback();
      return;
    }
    const cors = {
      "Access-Control-Allow-Origin": WEB_URL,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "PATCH, OPTIONS",
      "Access-Control-Allow-Headers":
        request.headers()["access-control-request-headers"] ?? "*",
    };
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    refused = true;
    await route.fulfill({
      status,
      headers: { ...cors, "Content-Type": "application/json" },
      body: JSON.stringify({
        success: false,
        statusCode: status,
        error: { code, message },
      }),
    });
  });
}

// ------------------------------------------------- the Discussions page's panel

/**
 * The Discussions page's panel on the note headed "Steeping basics". After a
 * reload the panel may come back open with the page; it is opened only if
 * it is not.
 */
async function openWorkspaceNote(page: Page) {
  const panel = page.getByRole("complementary", { name: "Discussion details" });
  await expect(page.getByText("Steeping basics").first()).toBeVisible({
    timeout: 60_000,
  });
  await panel.waitFor({ timeout: 5_000 }).catch(() => undefined);
  if (!(await panel.isVisible())) {
    await page.getByText("Steeping basics").first().click();
  }
  await expect(
    panel.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  return panel;
}

/** "Edit note" in the panel: the note opens in the notes editor. */
async function editWorkspaceNote(page: Page) {
  const panel = page.getByRole("complementary", { name: "Discussion details" });
  await panel.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();
  const editor = page.getByRole("textbox", { name: "Edit note" });
  await expect(
    editor.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  return editor;
}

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

test("a learner pastes a Notion page into a note, posts it and still sees its pictures after a reload", async ({
  page,
  academy,
}) => {
  // The lesson page's first build, the notes editor's chunk, two reloads.
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea pasting",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_paste");
  await academy.giveCourse(learner, course);
  const photo = await stageUpload(learner, course, 1);
  const asked = await answerNoteImageImports(page, {
    [POT_BLOCK]: { kind: "svg", svg: PICTURE_SVG },
    [PHOTO_BLOCK]: imported(photo),
  });
  await serveUploadedPictures(page);

  await openLesson(page, course, 1);
  await chooseNote(page);
  await pasteFromNotion(page, "Write a note", TEA_PAGE);
  await expect(
    page.getByRole("status").filter({ hasText: /^Pasted / }),
  ).toHaveText(/2 pictures added\.$/u, { timeout: 60_000 });
  expect(asked).toHaveLength(2);

  // A reload before posting brings the page back, pictures and all.
  await page.reload();
  await chooseNote(page);
  const editor = page.getByRole("textbox", { name: "Write a note" });
  await expect(
    editor.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    editor.getByRole("img", { name: "A photo of the leaves" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Post note" }).click();
  for (const pass of ["posted", "reloaded"]) {
    if (pass === "reloaded") await page.reload();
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
    await expect(page.getByText("<aside>")).toHaveCount(0);
  }
});

test("a note written before keeps opening in the Markdown box", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Tea Markdown",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_markdown");
  await academy.giveCourse(learner, course);
  await stageNote(learner, course, 1, {
    visibility: "private",
    content: "Plain **bold** words",
  });

  await openLesson(page, course, 1);
  await expect(page.getByText("Plain bold words")).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();
  const editor = page.getByRole("textbox", { name: "Edit note" });
  await expect(editor).toContainText("Plain **bold** words");

  // "and more " goes in before "words", the line's last word.
  await editor.click();
  await page.keyboard.press("End");
  for (let step = 0; step < "words".length; step += 1) {
    await page.keyboard.press("ArrowLeft");
  }
  await page.keyboard.type("and more ");
  await expect(editor).toContainText("Plain **bold** and more words");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Plain bold and more words")).toBeVisible();
});

test("a photo pasted into a note while it is edited shows once it is saved, and after a reload", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea edits",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_edit_photo");
  await academy.giveCourse(learner, course);
  await stageNote(learner, course, 1, {
    visibility: "private",
    doc: {
      schemaVersion: 1,
      blocks: [steepingHeading, paragraph("Warm the pot first.")],
    },
  });
  const photo = await stageUpload(learner, course, 1);
  const asked = await answerNoteImageImports(page, {
    [PHOTO_BLOCK]: imported(photo),
  });
  await serveUploadedPictures(page);

  await openLesson(page, course, 1);
  await expect(page.getByText("Warm the pot first.")).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();
  await pasteFromNotion(page, "Edit note", ONE_PHOTO_PAGE);
  await expect(
    page.getByRole("status").filter({ hasText: /^Pasted / }),
  ).toContainText("1 picture added.", { timeout: 60_000 });
  expect(asked).toEqual([PHOTO_BLOCK]);

  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("textbox", { name: "Edit note" })).toHaveCount(0);
  // The photo shows on the note at once, and again after a reload.
  for (const pass of ["saved", "reloaded"]) {
    if (pass === "reloaded") await page.reload();
    await expect(page.getByText("Warm the pot first.")).toBeVisible({
      timeout: 60_000,
    });
    const photoImage = page.getByRole("img", { name: "A photo of the leaves" });
    await photoImage.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        photoImage.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(0);
  }
});

test("a note written in the notes editor is edited in the notes editor from the discussions workspace", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea workspace edits",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_panel_edit");
  await academy.giveCourse(learner, course);
  await stageNote(learner, course, 1, {
    visibility: "private",
    doc: {
      schemaVersion: 1,
      blocks: [steepingHeading, paragraph("Use fresh water.")],
    },
  });
  const photo = await stageUpload(learner, course, 1);
  const asked = await answerNoteImageImports(page, {
    [PHOTO_BLOCK]: imported(photo),
  });
  await serveUploadedPictures(page);

  await page.goto("/discussions/notes");
  await page.getByText("Steeping basics").first().click({ timeout: 60_000 });
  const panel = page.getByRole("complementary", { name: "Discussion details" });
  await expect(
    panel.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  await panel.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();

  // The notes editor opens, with the note as it was written.
  const editor = page.getByRole("textbox", { name: "Edit note" });
  await expect(
    editor.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  await pasteFromNotion(page, "Edit note", ONE_PHOTO_PAGE);
  await expect(
    page.getByRole("status").filter({ hasText: /^Pasted / }),
  ).toContainText("1 picture added.", { timeout: 60_000 });
  expect(asked).toEqual([PHOTO_BLOCK]);
  await editor.getByText("Use fresh water.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Never boiling.");

  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Edit note" })).toHaveCount(0);
  // The words and the photo show once it is saved, and after a reload.
  for (const pass of ["saved", "reloaded"]) {
    if (pass === "reloaded") {
      await page.reload();
      // The panel may come back open with the page; if it does not, open it.
      await expect(page.getByText("Steeping basics").first()).toBeVisible({
        timeout: 60_000,
      });
      await panel.waitFor({ timeout: 5_000 }).catch(() => undefined);
      if (!(await panel.isVisible())) {
        await page.getByText("Steeping basics").first().click();
      }
    }
    await expect(
      panel.getByText("Use fresh water. Never boiling."),
    ).toBeVisible({ timeout: 60_000 });
    const photoImage = panel.getByRole("img", {
      name: "A photo of the leaves",
    });
    await photoImage.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        photoImage.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(0);
  }
});

test("a workspace note edit that only changes formatting is saved", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea workspace colours",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_panel_colour");
  await academy.giveCourse(learner, course);
  await stageNote(learner, course, 1, {
    visibility: "private",
    doc: {
      schemaVersion: 1,
      blocks: [steepingHeading, paragraph("Use fresh water.")],
    },
  });

  await page.goto("/discussions/notes");
  await openWorkspaceNote(page);
  let editor = await editWorkspaceNote(page);

  // The line is coloured blue: its words stay the same.
  await editor.getByText("Use fresh water.").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  const panel = page.getByRole("complementary", { name: "Discussion details" });
  await panel
    .getByRole("button", { name: "Text colour and background" })
    .click();
  await page.getByRole("button", { name: "Blue text" }).click();
  await expect(
    page.getByRole("button", { name: "Blue text", pressed: true }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Edit note" })).toHaveCount(0);

  // After a reload the line is still blue: the colour menu says so for it.
  await page.reload();
  await openWorkspaceNote(page);
  editor = await editWorkspaceNote(page);
  await editor.getByText("Use fresh water.").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await panel
    .getByRole("button", { name: "Text colour and background" })
    .click();
  await expect(
    page.getByRole("button", { name: "Blue text", pressed: true }),
  ).toBeVisible();
});

test("Escape in the colour menu keeps the note edit open", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea workspace menus",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_panel_escape");
  await academy.giveCourse(learner, course);
  await stageNote(learner, course, 1, {
    visibility: "private",
    doc: {
      schemaVersion: 1,
      blocks: [steepingHeading, paragraph("Use fresh water.")],
    },
  });

  await page.goto("/discussions/notes");
  const panel = await openWorkspaceNote(page);
  const editor = await editWorkspaceNote(page);
  await editor.getByText("Use fresh water.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Never boiling.");

  // Escape closes the colour menu, and only the menu.
  await panel
    .getByRole("button", { name: "Text colour and background" })
    .click();
  await expect(page.getByRole("button", { name: "Blue text" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Blue text" })).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(editor).toContainText("Use fresh water. Never boiling.");

  // The edit is still there to save.
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Edit note" })).toHaveCount(0);
  for (const pass of ["saved", "reloaded"]) {
    if (pass === "reloaded") {
      await page.reload();
      await openWorkspaceNote(page);
    }
    await expect(
      panel.getByText("Use fresh water. Never boiling."),
    ).toBeVisible({ timeout: 60_000 });
  }
});

test("a page with more pictures than a note holds still posts", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea photos",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_photos");
  await academy.giveCourse(learner, course);
  const photos = await Promise.all(
    Array.from({ length: 21 }, () => stageUpload(learner, course, 1)),
  );
  const asked = await answerNoteImageImports(
    page,
    Object.fromEntries(
      photos.map((photo, index) => [PHOTO_BLOCKS[index]!, imported(photo)]),
    ),
  );
  await serveUploadedPictures(page);

  await openLesson(page, course, 1);
  await chooseNote(page);
  await pasteFromNotion(page, "Write a note", TWENTY_ONE_PHOTOS_PAGE);
  const report = page.getByRole("status").filter({ hasText: /^Pasted / });
  await expect(report).toContainText(
    "20 pictures added. 1 picture could not be fetched.",
    { timeout: 60_000 },
  );
  await expect(report).toContainText("A note holds 20 pictures other than SVG");
  expect(asked).toHaveLength(20);

  await page.getByRole("button", { name: "Post note" }).click();
  // Posted, and still there after a reload: the server took the note.
  for (const pass of ["posted", "reloaded"]) {
    if (pass === "reloaded") await page.reload();
    await expect(page.getByText("Re-add this image: Photo 21")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole("img", { name: /^Photo \d+$/u })).toHaveCount(
      20,
    );
    const firstPhoto = page.getByRole("img", { name: "Photo 1", exact: true });
    await firstPhoto.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        firstPhoto.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(0);
  }
});

test("posting a note keeps the file attached to the comment being written", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Tea drafts",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_keep_files");
  await academy.giveCourse(learner, course);

  // A comment with a file, not yet posted.
  await openLesson(page, course, 1);
  await page
    .getByRole("button", { name: "Open discussion composer" })
    .click({ timeout: 60_000 });
  await page
    .getByLabel("Choose image, video, document, or code file")
    .setInputFiles({
      name: "brewing-times.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Green tea: two minutes."),
    });
  await expect(
    page.getByRole("button", { name: "Remove brewing-times.txt" }),
  ).toBeVisible();

  // A note is written and posted meanwhile.
  await page.getByRole("button", { name: "Post options" }).click();
  await page.getByRole("radio", { name: /Note/u }).click();
  await page.keyboard.press("Escape");
  const noteBox = page.getByRole("textbox", { name: "Write a note" });
  await noteBox.click({ timeout: 60_000 });
  await page.keyboard.type("Warm the pot first.");
  await page.getByRole("button", { name: "Post note" }).click();
  await expect(page.getByText("Warm the pot first.")).toBeVisible({
    timeout: 60_000,
  });

  // Back in the comment, its file is still there.
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await page.getByRole("button", { name: "Post options" }).click();
  await page.getByRole("radio", { name: /Comment/u }).click();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Remove brewing-times.txt" }),
  ).toBeVisible();
});

test("a note the server refuses stays in the box with the reason", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Tea refusals",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_refused");
  await academy.giveCourse(learner, course);
  await refuseNextNote(
    page,
    413,
    "NOTES_TOO_LARGE",
    "A note can be up to 500 KB. Use fewer or smaller pictures, or split it into two notes.",
  );

  await openLesson(page, course, 1);
  await chooseNote(page);
  await pasteFromNotion(page, "Write a note", SHORT_PAGE);
  await expect(
    page.getByRole("status").filter({ hasText: /^Pasted / }),
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Post note" }).click();
  await expect(page.getByText("A note can be up to 500 KB.")).toBeVisible();

  // What was written is back in the box.
  await chooseNote(page);
  await expect(
    page
      .getByRole("textbox", { name: "Write a note" })
      .getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible();
});

test("a lesson-panel note edit the server refuses stays in the editor", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Tea refused edits",
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  const learner = await academy.signedInLearner("notes_edit_refused");
  await academy.giveCourse(learner, course);
  await stageNote(learner, course, 1, {
    visibility: "private",
    doc: {
      schemaVersion: 1,
      blocks: [steepingHeading, paragraph("Warm the pot first.")],
    },
  });
  const refusal =
    "A picture in this note is not one you added. Paste it again.";
  await refuseNextNoteEdit(page, 400, "NOTE_PICTURE_INVALID", refusal);

  await openLesson(page, course, 1);
  await expect(page.getByText("Warm the pot first.")).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();
  const editor = page.getByRole("textbox", { name: "Edit note" });
  await editor.getByText("Warm the pot first.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Then pour.");
  await page.getByRole("button", { name: "Save changes" }).click();

  // The server's words, and the edit still open as it was written.
  await expect(
    page.getByRole("status").filter({ hasText: refusal }),
  ).toBeVisible();
  await expect(editor).toBeVisible();
  await expect(editor).toContainText("Warm the pot first. Then pour.");

  // Saved again, it goes through.
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("textbox", { name: "Edit note" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Warm the pot first. Then pour.")).toBeVisible({
    timeout: 60_000,
  });
});
