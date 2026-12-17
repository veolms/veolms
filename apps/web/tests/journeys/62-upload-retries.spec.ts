/**
 * A video upload that meets a bad moment: storage refuses a part once and the
 * upload sends it again by itself; storage refuses it for good and the card
 * says so and offers Retry; a failed replacement offers to send the new file
 * again, never to "Retry Transcoding" the old video.
 *
 * Storage and transcoding are outside VeoLMS: see support/videoUploadStub.ts.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";
import { stubVideoUpload, VIDEO_FILE } from "./support/videoUploadStub";

async function chooseVideoInFirstLesson(page: Page, courseId: string) {
  await page.goto(`/courses/${courseId}/edit/curriculum`);
  await page.getByText("1. Video lesson").click({ timeout: 90_000 });
  await page.getByLabel("Choose a video file").last().setInputFiles(VIDEO_FILE);
  await page.getByRole("button", { name: "Upload video", exact: true }).click();
}

test("a part that storage refuses once is sent again by itself", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "Video lesson", video: "none" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  await academy.signInAsAdmin();
  // The first answer is a server error; the next one is fine.
  const stub = await stubVideoUpload(context, course.lessons[1]!.mediaId!, {
    partAnswers: [503],
  });

  await chooseVideoInFirstLesson(page, course.id);

  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
  expect(stub.partRequests()).toBe(2);
});

test("an upload storage refuses for good says so, and Retry sends it again", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "Video lesson", video: "none" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  await academy.signInAsAdmin();
  await stubVideoUpload(context, course.lessons[1]!.mediaId!, {
    partAnswers: [400],
  });

  await chooseVideoInFirstLesson(page, course.id);

  await expect(
    page.getByText("Storage upload failed with status 400.").first(),
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Retry Upload" }).click();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
});

test("a failed replacement offers to send the new file again, not Retry Transcoding", async ({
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
  await stubVideoUpload(context, course.lessons[1]!.mediaId!, {
    partAnswers: [400],
  });

  await chooseVideoInFirstLesson(page, course.id);

  await expect(
    page.getByText("Storage upload failed with status 400.").first(),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page.getByRole("button", { name: "Retry Upload" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Retry Transcoding" }),
  ).toHaveCount(0);
});
