/**
 * Files in the lesson's comment box while a posted comment is edited: one
 * added to the edit is saved with it and comes back when the save is refused,
 * and one waiting in the new comment stays there. The same for a picture
 * pasted into a reply's edit, and on the Discussions page.
 */
import type { Locator, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import {
  expect,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

async function lessonWithComments(
  page: Page,
  academy: Academy,
  ...comments: string[]
) {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("edit_files");
  await academy.giveCourse(learner, course);
  for (const content of comments) await postComment(page, course, content);
  await openLesson(page, course, 1);
  return course;
}

async function postComment(page: Page, course: TestCourse, content: string) {
  const lessonId = course.lessons[0]!.id;
  const reply = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    { data: { courseId: course.id, lessonId, kind: "comment", content } },
  );
  expect(reply.ok(), await reply.text()).toBe(true);
  return ((await reply.json()) as { data: { id: string } }).data.id;
}

/** A lesson with one comment that the learner has answered. */
async function lessonWithReply(page: Page, academy: Academy) {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("edit_files"), course);
  const threadId = await postComment(page, course, "A question");
  const reply = await page.request.post(`${API}/threads/${threadId}/replies`, {
    data: { content: "My answer" },
  });
  expect(reply.ok(), await reply.text()).toBe(true);
  return course;
}

/** Pastes a picture, as a screenshot is pasted. */
async function pastePicture(box: Locator, name: string) {
  await box.click();
  await box.evaluate((element, fileName) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([new Uint8Array(8)], fileName, { type: "image/png" }),
    );
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, name);
}

const commentWith = (page: Page, text: string) =>
  page.locator("article[data-tap-gesture]", { hasText: text }).first();
const editBox = (page: Page) =>
  page.getByRole("textbox", { name: "Edit comment" });
const saveEdit = (page: Page) =>
  page.locator("[data-comment-post-button] button").first().click();
const chosenFile = (page: Page, name: string) =>
  page.getByRole("button", { name: `Remove ${name}` });

async function editComment(page: Page, text: string) {
  // The menu closes when the page moves under it: then it is opened again.
  await expect(async () => {
    await commentWith(page, text)
      .getByRole("button", { name: /^More actions for/u })
      .click({ timeout: 3_000 });
    await page
      .getByRole("menuitem", { name: "Edit" })
      .click({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(editBox(page)).toContainText(text);
}

async function attach(page: Page, name: string) {
  await page
    .getByLabel("Choose image, video, document, or code file")
    .setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("My plan."),
    });
  await expect(chosenFile(page, name)).toBeVisible();
}

/**
 * The tests have no file store: the upload is answered here, and so is the
 * edit that names it (the API's part is in its own flow test).
 */
async function answerUploadAndEdit(page: Page, name: string) {
  const picture = name.endsWith(".png");
  const file = {
    id: crypto.randomUUID(),
    kind: picture ? "image" : "document",
    fileName: name,
    fileUrl: "/pretend-file-store",
    mimeType: picture ? "image/png" : "text/plain",
    fileSize: 8,
  };
  const edits: Array<{ content: string; attachmentIds?: string[] }> = [];
  const state = { refuse: false };
  const answer = (path: RegExp, data: (body: string | null) => object | null) =>
    page.route(path, async (route) => {
      const { origin = "*" } = route.request().headers();
      const headers = {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type, x-csrf-token",
        "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      };
      const method = route.request().method();
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (method === "GET") return route.fallback();
      const json = data(route.request().postData());
      if (!json) return route.abort();
      return route.fulfill({ headers, json: { success: true, data: json } });
    });
  await answer(/\/attachments\/initiate$/u, () => ({
    attachmentId: file.id,
    uploadUrl: new URL("/pretend-file-store", page.url()).href,
  }));
  await page.route(/\/pretend-file-store$/u, (route) =>
    route.fulfill({ status: 200 }),
  );
  await answer(/\/attachments\/complete$/u, () => file);
  await answer(/\/v1\/(?:threads|replies)\/[^/]+$/u, (body) => {
    const edit = JSON.parse(body ?? "{}") as (typeof edits)[number];
    edits.push(edit);
    if (state.refuse) return null;
    return {
      content: edit.content,
      plainText: edit.content,
      visibility: "public",
      updatedAt: new Date().toISOString(),
      attachments: edit.attachmentIds ? [file] : [],
    };
  });
  return { file, edits, state };
}

test("a file added while editing a comment is saved with it, also after a refused save", async ({
  page,
  academy,
}) => {
  await lessonWithComments(page, academy, "My first comment");
  const { file, edits, state } = await answerUploadAndEdit(page, "plan.txt");

  await editComment(page, "My first comment");
  await attach(page, "plan.txt");

  // Refused: the edit is open again with its file.
  state.refuse = true;
  await saveEdit(page);
  await expect(
    page.getByText("Failed to update discussion entry. Please try again."),
  ).toBeVisible();
  await expect(editBox(page)).toContainText("My first comment");
  await expect(chosenFile(page, "plan.txt")).toBeVisible();

  state.refuse = false;
  await saveEdit(page);
  await expect(editBox(page)).toHaveCount(0);
  await expect(commentWith(page, "My first comment")).toContainText("plan.txt");
  await expect.poll(() => edits.at(-1)?.attachmentIds).toEqual([file.id]);
});

test("a file waiting in a new comment stays there while an older comment is edited", async ({
  page,
  academy,
}) => {
  await lessonWithComments(page, academy, "An older comment");
  const { edits } = await answerUploadAndEdit(page, "plan.txt");

  await page.getByRole("button", { name: "Open discussion composer" }).click();
  const newComment = page.getByRole("textbox", { name: "Write a comment" });
  await newComment.click();
  await page.keyboard.type("Not posted yet");
  await attach(page, "plan.txt");

  await editComment(page, "An older comment");
  await expect(chosenFile(page, "plan.txt")).toHaveCount(0);
  await editBox(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(", corrected");
  await saveEdit(page);
  await expect(editBox(page)).toHaveCount(0);
  await expect.poll(() => edits.length).toBe(1);
  expect(edits[0]!.attachmentIds).toBeUndefined();

  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await expect(newComment).toContainText("Not posted yet");
  await expect(chosenFile(page, "plan.txt")).toBeVisible();
});

test("a file added to an edit is asked about before it is thrown away", async ({
  page,
  academy,
}) => {
  await lessonWithComments(page, academy, "One comment", "Another comment");
  await editComment(page, "One comment");
  await attach(page, "plan.txt");

  // Another comment's edit takes the editor: the file waits for its own.
  await editComment(page, "Another comment");
  await expect(chosenFile(page, "plan.txt")).toHaveCount(0);
  await editComment(page, "One comment");
  await expect(chosenFile(page, "plan.txt")).toBeVisible();

  await page.getByRole("button", { name: "Cancel editing" }).click();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(editBox(page)).toHaveCount(0);
  await editComment(page, "One comment");
  await expect(chosenFile(page, "plan.txt")).toHaveCount(0);
});

test("a picture pasted into a reply's edit is saved with it, also after a refused save", async ({
  page,
  academy,
}) => {
  await openLesson(page, await lessonWithReply(page, academy), 1);
  const { file, edits, state } = await answerUploadAndEdit(page, "shot.png");
  await commentWith(page, "A question")
    .getByRole("button", { name: "View 1 reply" })
    .click();
  const answer = page
    .locator('article[id^="discussion-entry-"]', { hasText: "My answer" })
    .last();
  await answer.getByRole("button", { name: /^More actions for/u }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const forms = page.getByRole("textbox", { name: /^Edit reply by/u });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await pastePicture(forms, "shot.png");
  await expect(chosenFile(page, "shot.png")).toHaveCount(1);

  // Its thread, opened beside the list, has the same edit with its picture.
  await commentWith(page, "A question")
    .getByRole("button", { name: "Reply", exact: true })
    .first()
    .click();
  await expect(forms).toHaveCount(2);
  await expect(chosenFile(page, "shot.png")).toHaveCount(2);

  state.refuse = true;
  await save.last().click();
  await expect(
    page.getByText("Failed to update reply. Please try again.").first(),
  ).toBeVisible();
  await expect(chosenFile(page, "shot.png")).toHaveCount(2);

  state.refuse = false;
  await save.last().click();
  await expect(forms).toHaveCount(0);
  await expect.poll(() => edits.at(-1)?.attachmentIds).toEqual([file.id]);
  await expect(chosenFile(page, "shot.png")).toHaveCount(0);
  await expect(page.getByAltText("shot.png").first()).toBeAttached();
});

test("a comment's menu opened as the page comes to rest stays open, and closes when the page scrolls on", async ({
  page,
  academy,
}) => {
  await lessonWithComments(page, academy, "One comment");
  const more = commentWith(page, "One comment").getByRole("button", {
    name: /^More actions for/u,
  });
  // Not while the page still moves it by itself.
  let last = "";
  await expect
    .poll(
      async () => {
        const before = last;
        last = JSON.stringify(await more.boundingBox());
        return last === before;
      },
      { intervals: [300] },
    )
    .toBe(true);
  // The page's last scroll is told only after the press.
  const scrolled = await more.evaluate((button: HTMLElement) => {
    const main = document.querySelector("main")!;
    const before = main.scrollTop;
    main.scrollTop = before > 0 ? before - 1 : 1;
    button.click();
    return main.scrollTop !== before;
  });
  expect(scrolled).toBe(true);
  const edit = page.getByRole("menuitem", { name: "Edit" });
  await expect(edit).toBeVisible();
  // Long enough for that scroll to have been told.
  await page.waitForTimeout(500);
  await expect(edit).toBeVisible();

  await page.evaluate(() => {
    const main = document.querySelector("main")!;
    main.scrollTop += main.scrollTop >= 40 ? -40 : 40;
  });
  await expect(edit).toHaveCount(0);
});

test("a picture pasted into an edit on the Discussions page is saved with it", async ({
  page,
  academy,
}) => {
  await lessonWithReply(page, academy);
  await page.goto("/discussions/all");
  const { file, edits, state } = await answerUploadAndEdit(page, "shot.png");
  await page.getByText("A question").first().click();
  const save = page.getByRole("button", { name: "Save", exact: true });

  // A reply, then the comment itself.
  for (const [menu, label] of [
    [/^More actions for (?!discussion)/u, "Edit reply"],
    [/^More actions for discussion$/u, "Edit comment"],
  ] as const) {
    await page.getByRole("button", { name: menu }).last().click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const box = page.getByRole("textbox", { name: label });
    await pastePicture(box, "shot.png");
    await expect(chosenFile(page, "shot.png")).toBeVisible();

    state.refuse = true;
    await save.click();
    await expect(page.getByText("Couldn't save your changes")).toBeVisible();
    await expect(chosenFile(page, "shot.png")).toBeVisible();

    state.refuse = false;
    await save.click();
    await expect(box).toHaveCount(0);
    expect(edits.at(-1)?.attachmentIds).toEqual([file.id]);
  }
});
