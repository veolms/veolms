/**
 * Lesson notes. A course's owner writes notes for a lesson in Notes on its
 * Edit lesson page, pasting a Notion page into it, and publishes them. A
 * learner who may open the lesson opens the notes from the lesson card's
 * Notes button and reads them beside the player, at `?view=notes`. Learners
 * only ever read what was published, and a lesson that is locked keeps its
 * notes locked too.
 *
 * Notion's clipboard is played by the test: a paste event carrying a small,
 * made-up `text/_notion-blocks-v3-production` payload. The one picture in it
 * would be fetched from Notion by the API; here the browser's request is
 * answered by the test, so nothing reaches the internet.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL, WEB_URL } from "./support/ports";
import {
  expect,
  expectVideoToPlay,
  lessonInList,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

// ------------------------------------------------------------------ the stage

type Inline = { type: "text"; text: string; marks?: { type: string }[] };
const text = (value: string): Inline => ({ type: "text", text: value });
const paragraph = (value: string) => ({
  type: "paragraph",
  content: [text(value)],
});

/** Writes a lesson's notes as its owner would, and publishes them. */
async function writeNotes(
  course: TestCourse,
  lessonNumber: number,
  blocks: unknown[],
  { publish = true }: { publish?: boolean } = {},
) {
  const response = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[lessonNumber - 1]!.id,
      doc: { schemaVersion: 1, blocks },
      publish,
    }),
  });
  if (!response.ok) throw new Error(`Lesson notes: ${await response.text()}`);
}

/** The lesson's Edit lesson page, open on Notes. */
async function openNotesTab(
  page: Page,
  course: TestCourse,
  lessonNumber: number,
) {
  const lessonId = course.lessons[lessonNumber - 1]!.id;
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  await expect(page.getByRole("textbox", { name: "Lesson notes" })).toBeVisible(
    { timeout: 90_000 },
  );
}

function saveStatus(page: Page, words: string) {
  return page.getByRole("status").filter({ hasText: new RegExp(`^${words}$`) });
}

/**
 * The page's top Save button (the whole Edit lesson page saves together).
 */
function savePageButton(page: Page) {
  return page.getByRole("button", { name: "Save", exact: true });
}

/**
 * Publish of the notes, in the Edit lesson page's right panel.
 */
function publishNoteButton(page: Page) {
  return page
    .getByRole("complementary", { name: "This note" })
    .getByRole("button", { name: "Publish note", exact: true });
}

/** A learner who has the course, signed in in this browser. */
async function learnerWithCourse(academy: Academy, course: TestCourse) {
  const learner = await academy.signedInLearner("notes_reader");
  await academy.giveCourse(learner, course);
  return learner;
}

async function openNotesFromMenu(
  page: Page,
  lessonNumber: number,
  lessonTitle: string,
) {
  // The card's own Notes button.
  await lessonInList(page, lessonNumber).hover();
  await page
    .getByRole("button", {
      name: `Notes for lecture ${lessonNumber}: ${lessonTitle}`,
      exact: true,
    })
    .click();
}

// ------------------------------------------------------------ Notion's payload

const SPACE_ID = "0b6f3c2e-1d4a-4e5b-8c7d-9e0f1a2b3c4d";
const IMAGE_ID = "5a1e0000-0000-4000-8000-0000000000a1";
const IMAGE_SOURCE =
  "attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:tea-pot.svg";

interface FakeBlock {
  type: string;
  id: string;
  properties?: Record<string, unknown>;
  format?: Record<string, unknown>;
  children?: FakeBlock[];
}

let blockCounter = 0;
function block(
  type: string,
  fields: Omit<FakeBlock, "type" | "id"> & { id?: string } = {},
): FakeBlock {
  blockCounter += 1;
  const id =
    fields.id ??
    `5a1e0000-0000-4000-8000-${String(blockCounter).padStart(12, "0")}`;
  return { type, ...fields, id };
}
const richText = (...segments: (string | [string, unknown[][]])[]) =>
  segments.map((segment) =>
    typeof segment === "string" ? [segment] : segment,
  );

/** Notion's `blocks` payload: each selected block with its subtree. */
function notionPayload(roots: FakeBlock[]) {
  const pageId = "5a1e0000-0000-4000-8000-00000000ffff";
  return {
    action: "copy",
    wasContiguousSelection: true,
    blocks: roots.map((root) => {
      const records: Record<string, { value: Record<string, unknown> }> = {};
      const add = (entry: FakeBlock, parentId: string) => {
        records[entry.id] = {
          value: {
            id: entry.id,
            version: 1,
            type: entry.type,
            parent_id: parentId,
            parent_table: "block",
            alive: true,
            space_id: SPACE_ID,
            ...(entry.properties ? { properties: entry.properties } : {}),
            ...(entry.format ? { format: entry.format } : {}),
            ...(entry.children?.length
              ? { content: entry.children.map((child) => child.id) }
              : {}),
          },
        };
        for (const child of entry.children ?? []) add(child, entry.id);
      };
      add(root, pageId);
      return {
        blockId: root.id,
        blockSubtree: { __version__: 3, block: records },
      };
    }),
  };
}

/** A made-up page: a heading, text, a callout, a toggle, columns, a picture. */
const NOTION_PAGE = notionPayload([
  block("sub_header", { properties: { title: richText("Steeping basics") } }),
  block("text", {
    properties: {
      title: richText("Always use ", ["fresh water", [["b"]]], " for tea."),
    },
  }),
  block("callout", {
    properties: { title: richText("Never boil green tea leaves") },
    format: { page_icon: "💡", block_color: "yellow_background" },
  }),
  block("toggle", {
    properties: { title: richText("What is the right temperature?") },
    children: [
      block("text", {
        properties: { title: richText("Eighty degrees for green tea") },
      }),
    ],
  }),
  block("column_list", {
    children: [
      block("column", {
        format: { column_ratio: 0.25 },
        children: [
          block("bulleted_list", {
            properties: { title: richText("Left column: the leaves") },
          }),
        ],
      }),
      block("column", {
        format: { column_ratio: 0.75 },
        children: [
          block("bulleted_list", {
            properties: { title: richText("Right column: the water") },
          }),
        ],
      }),
    ],
  }),
  block("image", {
    id: IMAGE_ID,
    properties: {
      source: [[IMAGE_SOURCE]],
      title: [["tea-pot.svg"]],
      caption: richText("A small tea pot"),
    },
    format: { display_source: IMAGE_SOURCE, block_alignment: "left" },
  }),
]);

const PICTURE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>';

/**
 * Notion's picture is not fetched from the internet: the API's import
 * route is answered here, in the API's usual envelope. Returns how many
 * pictures were asked for.
 */
async function answerPictureImports(page: Page) {
  const asked: string[] = [];
  await page.route("**/notes/import-image", async (route) => {
    const request = route.request();
    const cors = {
      "Access-Control-Allow-Origin": WEB_URL,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        request.headers()["access-control-request-headers"] ?? "*",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    asked.push(request.postData() ?? "");
    await route.fulfill({
      status: 200,
      headers: { ...cors, "Content-Type": "application/json" },
      body: JSON.stringify({
        success: true,
        data: { kind: "svg", svg: PICTURE_SVG },
      }),
    });
  });
  return asked;
}

/** Notion's copy lands in the editor: a paste event with its block data. */
async function pasteFromNotion(page: Page, payload: unknown) {
  await page.getByRole("textbox", { name: "Lesson notes" }).click();
  await page
    .getByRole("textbox", { name: "Lesson notes" })
    .evaluate((editor, json) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/_notion-blocks-v3-production", json);
      editor.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, JSON.stringify(payload));
}

// ------------------------------------------------------------------ journeys

test("owner pastes Notion notes and a learner reads them", async ({
  page,
  academy,
}) => {
  // The studio's first build, the editor's chunk, then the player.
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Tea Basics",
    pricing: "free",
    lessons: [
      { title: "Brewing basics", preview: true },
      { title: "Steeping time" },
    ],
  });
  const pictureRequests = await answerPictureImports(page);

  // The owner pastes the page, sees what came over, saves and publishes.
  await academy.signInAsAdmin();
  await openNotesTab(page, course, 2);
  await pasteFromNotion(page, NOTION_PAGE);
  await expect(
    page.getByRole("status").filter({ hasText: /^Pasted \d+ blocks?\./ }),
  ).toHaveText(/^Pasted 11 blocks\. 1 picture added\.$/u);
  expect(pictureRequests).toHaveLength(1);
  const editor = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(
    editor.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible();
  await expect(editor.getByText("Never boil green tea leaves")).toBeVisible();

  await savePageButton(page).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await publishNoteButton(page).click();
  await expect(saveStatus(page, "Published")).toBeVisible();

  // A learner opens them from the lesson card's Notes button, which the
  // open lesson's card has.
  await learnerWithCourse(academy, course);
  await openLesson(page, course, 2);
  await openNotesFromMenu(page, 2, "Steeping time");

  await expect(page).toHaveURL(/view=notes/u);
  await expect(
    page.getByRole("heading", { name: "Steeping basics" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Always use fresh water for tea.")).toBeVisible();
  await expect(page.getByText("Never boil green tea leaves")).toBeVisible();
  await expect(page.getByText("Left column: the leaves")).toBeVisible();
  await expect(page.getByText("Right column: the water")).toBeVisible();
  await expect(
    page.getByRole("img", { name: "A small tea pot" }),
  ).toBeVisible();

  // What a toggle holds opens when it is clicked.
  const hidden = page.getByText("Eighty degrees for green tea");
  await expect(hidden).toBeHidden();
  await page.getByText("What is the right temperature?").click();
  await expect(hidden).toBeVisible();
});

const SECTIONS = Array.from({ length: 12 }, (_, index) => index + 1);

/** A long note: twelve headed sections, so the later ones are far down. */
const LONG_NOTE = SECTIONS.flatMap((number) => [
  {
    type: "heading",
    level: 2,
    id: `section-${number}`,
    toggle: false,
    content: [text(`Section ${number} of the tea guide`)],
  },
  ...Array.from({ length: 6 }, (_, line) =>
    paragraph(
      `Section ${number}, line ${line + 1}: leaves, water, patience and a good pot make a good cup of tea.`,
    ),
  ),
]);

test("heading link opens at the heading", async ({ page, academy }) => {
  const course = await academy.createCourse({ pricing: "free" });
  await writeNotes(course, 1, LONG_NOTE);
  await learnerWithCourse(academy, course);

  await page.goto(`/learn/${course.slug}/lecture-1?view=notes#section-10`);

  const heading = page.getByRole("heading", {
    name: "Section 10 of the tea guide",
  });
  await expect(heading).toBeInViewport({ timeout: 60_000 });
  await expect(heading).toHaveAttribute("id", "section-10");
  // The note is open at that heading, not at its top.
  await expect(
    page.getByRole("heading", { name: "Section 1 of the tea guide" }),
  ).not.toBeInViewport();
  await expect(page).toHaveURL(/view=notes#section-10$/u);
});

test("notes link to a locked lesson shows the lock", async ({
  page,
  academy,
}) => {
  const free = await academy.createCourse();
  const paid = await academy.createCourse({
    title: "Tea in Depth",
    price: 999,
  });
  for (const course of [free, paid]) {
    await writeNotes(course, 3, [paragraph("Notes only for learners")]);
  }

  // A visitor who has not signed in is asked to log in.
  await page.goto(`/learn/${free.slug}/lecture-3?view=notes`);
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Log in to dive in" }),
  ).toBeVisible();
  await expect(page.getByText("Notes only for learners")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to video" })).toHaveCount(
    0,
  );

  // A learner who has not bought the course is asked to unlock it.
  await academy.signedInLearner("notes_not_bought");
  await page.goto(`/learn/${paid.slug}/lecture-3?view=notes`);
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible();
  await expect(page.getByText("Notes only for learners")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to video" })).toHaveCount(
    0,
  );
});

test("Back to video returns to the player", async ({ page, academy }) => {
  const course = await academy.createCourse({ pricing: "free" });
  await writeNotes(course, 1, [
    paragraph("Warm the pot first"),
    { type: "math", latex: "v = \\frac{d}{t}" },
    // A formula with a mistake in it.
    { type: "math", latex: "\\frac{1}{" },
  ]);
  await learnerWithCourse(academy, course);

  await page.goto(`/learn/${course.slug}/lecture-1?view=notes`);
  await expect(page.getByText("Warm the pot first")).toBeVisible({
    timeout: 60_000,
  });
  // The formula is drawn; the faulty one shows what was typed.
  await expect(page.getByRole("math")).toHaveCount(1);
  await expect(page.getByRole("math")).toBeVisible();
  await expect(page.getByText("\\frac{1}{", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Back to video" }).click();

  await expect(page).not.toHaveURL(/view=notes/u);
  await expect(page.getByText("Warm the pot first")).toHaveCount(0);
  await expectVideoToPlay(page);
});

test("a draft stays hidden until it is published", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  await writeNotes(course, 1, [paragraph("Steep for three minutes.")]);
  const learner = await learnerWithCourse(academy, course);

  // The owner adds a sentence and saves it, without publishing.
  await academy.signInAsAdmin();
  await openNotesTab(page, course, 1);
  const editor = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(editor.getByText("Steep for three minutes.")).toBeVisible();
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Then add the milk.");
  await savePageButton(page).click();
  await expect(
    saveStatus(page, "Published, with unpublished changes"),
  ).toBeVisible();

  // The learner still reads what was published.
  await academy.signInAs(learner);
  await page.goto(`/learn/${course.slug}/lecture-1?view=notes`);
  await expect(page.getByText("Steep for three minutes.")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText("Then add the milk.")).toHaveCount(0);

  // Once the owner publishes, the learner reads the new text.
  await academy.signInAsAdmin();
  await openNotesTab(page, course, 1);
  await publishNoteButton(page).click();
  await expect(saveStatus(page, "Published")).toBeVisible();
  await academy.signInAs(learner);
  await page.goto(`/learn/${course.slug}/lecture-1?view=notes`);
  await expect(
    page.getByText("Steep for three minutes. Then add the milk."),
  ).toBeVisible({ timeout: 60_000 });
});

test("the studio asks before leaving notes that are not saved", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    pricing: "free",
    lessons: [{ title: "Brewing basics", preview: true }],
  });
  await academy.signInAsAdmin();
  await openNotesTab(page, course, 1);

  // The owner types, and does not save.
  const editor = page.getByRole("textbox", { name: "Lesson notes" });
  await editor.click();
  await page.keyboard.type("Rinse the cup first.");
  await expect(saveStatus(page, "Not saved")).toBeVisible();

  // Leaving the Edit lesson page asks; the owner stays and loses nothing.
  const browserDialogs: string[] = [];
  page.on("dialog", (dialog) => {
    browserDialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await page.getByRole("link", { name: "Back to Edit course" }).click();
  const leaveDialog = page.getByRole("dialog", {
    name: "Leave without saving?",
  });
  await expect(leaveDialog).toBeVisible();
  await expect(
    leaveDialog.getByText(
      "You have unsaved changes. They stay on this computer, so you can come back to them. Leave anyway?",
    ),
  ).toBeVisible();
  await leaveDialog.getByRole("button", { name: "Stay", exact: true }).click();
  await expect(leaveDialog).toBeHidden();
  await expect(page).toHaveURL(
    new RegExp(
      `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}`,
      "u",
    ),
  );
  await expect(editor.getByText("Rinse the cup first.")).toBeVisible();
  await expect(saveStatus(page, "Not saved")).toBeVisible();

  // Asked again, Leave leaves: the Curriculum opens. Back on the notes,
  // the typing is still there, kept on this computer.
  await page.getByRole("link", { name: "Back to Edit course" }).click();
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/curriculum`, "u"),
  );
  await openNotesTab(page, course, 1);
  await expect(editor.getByText("Rinse the cup first.")).toBeVisible();

  // Once saved, leaving does not ask.
  await savePageButton(page).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await expect(saveStatus(page, "Saved")).toBeVisible();
  await page.getByRole("link", { name: "Back to Edit course" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/curriculum`, "u"),
  );
  await expect(leaveDialog).toBeHidden();
  await page.getByRole("tab", { name: "Pricing", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/pricing`, "u"),
  );
  expect(browserDialogs).toHaveLength(0);
});
