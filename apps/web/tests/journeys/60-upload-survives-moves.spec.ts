/**
 * A video upload started in a lesson card goes on when the author moves on:
 * opens other lessons, collapses the section, or goes to another part of the
 * course editor. The upload tray lists it meanwhile, and the lesson has its
 * video once the upload ends, whether or not its card was open.
 *
 * Storage and transcoding are outside VeoLMS: see support/videoUploadStub.ts.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";
import { stubVideoUpload, VIDEO_FILE } from "./support/videoUploadStub";

const LESSONS = [
  { title: "Uploading lesson", video: "none" as const },
  { title: "Second lesson", video: "none" as const },
  { title: "Third lesson", video: "none" as const },
  { title: "Fourth lesson", video: "none" as const },
  { title: "Queued media fixture", video: "queued" as const },
];

/** Opens lesson 1 and starts uploading a video in it (the stub holds it). */
async function startUploadInFirstLesson(page: Page, courseId: string) {
  await page.goto(`/courses/${courseId}/edit/curriculum`);
  await page.getByText("1. Uploading lesson").click({ timeout: 90_000 });
  await page.getByLabel("Choose a video file").last().setInputFiles(VIDEO_FILE);
  await page.getByRole("button", { name: "Upload video", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cancel upload" }),
  ).toBeVisible();
}

function tray(page: Page) {
  return page.getByRole("region", { name: "Video uploads" });
}

test("an upload goes on while other lessons are opened, and the tray lists it", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: LESSONS,
  });
  await academy.signInAsAdmin();
  const stub = await stubVideoUpload(context, course.lessons[4]!.mediaId!, {
    held: true,
  });

  await startUploadInFirstLesson(page, course.id);

  // Close the card and open three others.
  await page.getByText("1. Uploading lesson").click();
  for (const title of [
    "2. Second lesson",
    "3. Third lesson",
    "4. Fourth lesson",
  ]) {
    await page.getByText(title).click();
  }

  // The tray still says the first lesson's video is on its way.
  await expect(tray(page).getByText("Uploading lesson")).toBeVisible();
  await expect(tray(page).getByText(/Uploading… \d+%/u)).toBeVisible();

  stub.release();
  await expect(tray(page)).toBeHidden({ timeout: 60_000 });
  await page.getByText("1. Uploading lesson").click();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible();
});

test("an upload goes on when its section is collapsed", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: LESSONS,
  });
  await academy.signInAsAdmin();
  const stub = await stubVideoUpload(context, course.lessons[4]!.mediaId!, {
    held: true,
  });

  await startUploadInFirstLesson(page, course.id);

  await page.getByRole("button", { name: "Collapse section" }).first().click();
  await expect(tray(page).getByText("Uploading lesson")).toBeVisible();

  stub.release();
  await expect(tray(page)).toBeHidden({ timeout: 60_000 });
  await page.getByRole("button", { name: "Expand section" }).first().click();
  await page.getByText("1. Uploading lesson").click();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible();
});

test("an upload goes on when the author goes to Pricing and comes back", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: LESSONS,
  });
  await academy.signInAsAdmin();
  const stub = await stubVideoUpload(context, course.lessons[4]!.mediaId!, {
    held: true,
  });

  await startUploadInFirstLesson(page, course.id);

  // Pricing is two parts away: Curriculum is not kept on the page.
  await page.getByRole("tab", { name: "Pricing", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Pricing", exact: true }),
  ).toBeVisible();
  await expect(tray(page).getByText("Uploading lesson")).toBeVisible();

  // The upload ends while the lesson is not on screen: it is attached anyway.
  stub.release();
  await expect(tray(page)).toBeHidden({ timeout: 60_000 });

  await page.getByRole("tab", { name: "Curriculum", exact: true }).click();
  await page.getByText("1. Uploading lesson").click({ timeout: 60_000 });
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
});
