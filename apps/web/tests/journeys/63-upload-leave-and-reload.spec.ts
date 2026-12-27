/**
 * While a video uploads, the editor never lets it be lost by accident:
 * leaving the editor by a link asks first, and a new build of the site does
 * not reload the page under it (the tray says to reload when the uploads
 * finish).
 *
 * Storage and transcoding are outside VeoLMS: see support/videoUploadStub.ts.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";
import { stubVideoUpload, VIDEO_FILE } from "./support/videoUploadStub";

async function startHeldUpload(page: Page, courseId: string) {
  await page.goto(`/courses/${courseId}/edit/curriculum`);
  await page.getByText("1. Uploading lesson").click({ timeout: 90_000 });
  await page.getByLabel("Choose a video file").last().setInputFiles(VIDEO_FILE);
  await page.getByRole("button", { name: "Upload video", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cancel upload" }),
  ).toBeVisible();
}

test("leaving the editor while a video uploads asks first", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "Uploading lesson", video: "none" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  await academy.signInAsAdmin();
  await stubVideoUpload(context, course.lessons[1]!.mediaId!, { held: true });
  await startHeldUpload(page, course.id);

  await page.getByRole("link", { name: "Orders" }).click();
  const question = page.getByRole("alertdialog", {
    name: "Leave while a video uploads?",
  });
  await expect(question).toBeVisible();

  // Stay: the page and the upload are as they were.
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toBeHidden();
  await expect(page).toHaveURL(/\/edit\/curriculum/u);
  await expect(
    page.getByRole("region", { name: "Video uploads" }),
  ).toBeVisible();

  // Leave: the link is followed.
  await page.getByRole("link", { name: "Orders" }).click();
  await question
    .getByRole("button", { name: "Leave and stop the upload" })
    .click();
  await expect(page).toHaveURL(/\/orders/u);
});

test("a new build does not reload the page under a running upload", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "Uploading lesson", video: "none" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  await academy.signInAsAdmin();
  const stub = await stubVideoUpload(context, course.lessons[1]!.mediaId!, {
    held: true,
  });
  await startHeldUpload(page, course.id);

  // What the browser reports when a deploy took a screen's file away.
  await page.evaluate(() => {
    (window as unknown as { editorStillHere: boolean }).editorStillHere = true;
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });

  const tray = page.getByRole("region", { name: "Video uploads" });
  await expect(
    tray.getByText("A new version is ready. Reload when your uploads finish."),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { editorStillHere?: boolean }).editorStillHere,
    ),
  ).toBe(true);

  // Once the upload is done the tray offers the reload.
  stub.release();
  await expect(tray.getByRole("button", { name: "Reload now" })).toBeVisible({
    timeout: 60_000,
  });
});

test("leaving the Edit lesson page while a video uploads asks first, even after its Notes part was opened", async ({
  page,
  context,
  academy,
}) => {
  // The Edit lesson page is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "Uploading lesson", video: "none" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  await academy.signInAsAdmin();
  await stubVideoUpload(context, course.lessons[1]!.mediaId!, { held: true });

  // Open the Notes part (its editor stays mounted), then go back to Content.
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=notes`,
  );
  await expect(page.getByRole("textbox", { name: "Lesson notes" })).toBeVisible(
    { timeout: 90_000 },
  );
  await page
    .getByRole("navigation", { name: "Lesson parts" })
    .getByRole("button", { name: "Content", exact: true })
    .click();

  await page
    .getByLabel("Choose a video file")
    .first()
    .setInputFiles(VIDEO_FILE);
  await page.getByRole("button", { name: "Upload video", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Video uploads" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Back to Edit course" }).click();
  const question = page.getByRole("alertdialog", {
    name: "Leave while a video uploads?",
  });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(page).toHaveURL(/\/edit\/lessons\//u);
  await expect(
    page.getByRole("region", { name: "Video uploads" }),
  ).toBeVisible();
});

test("a part that cannot load offline does not ask for a reload while a new video is being added", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "Video lesson", video: "ready" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  await academy.signInAsAdmin();
  await stubVideoUpload(context, course.lessons[1]!.mediaId!);
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}`,
  );
  // Sent, and now processed: it replaces the lesson's video once it plays.
  const chooser = page.getByLabel("Choose a video file").first();
  await chooser.waitFor({ state: "attached", timeout: 90_000 });
  await chooser.setInputFiles(VIDEO_FILE);
  await page.getByRole("button", { name: "Upload video", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Video uploads" })
      .getByText("Sent. Waiting to be added to the lesson…"),
  ).toBeVisible({ timeout: 60_000 });

  await context.setOffline(true);
  await page
    .getByRole("navigation", { name: "Lesson parts" })
    .getByRole("button", { name: /^Notes/u })
    .click();
  await expect(
    page.getByRole("heading", { name: "You're offline" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Your video uploads are still running/u),
  ).toBeVisible();
  await expect(page.getByText(/Reload once/u)).toHaveCount(0);
  await context.setOffline(false);
});
