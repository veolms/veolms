/**
 * A video upload that meets a bad moment: storage refuses a part once and the
 * upload sends it again by itself; storage refuses it for good and the card
 * says so and offers Retry; a failed replacement offers to send the new file
 * again, never to "Retry Transcoding" the old video; the bar of a video sent
 * in several parts only ever moves forward, also when a part is sent again.
 * A small video goes up in one request, not in parts, and is sent again too.
 *
 * Storage and transcoding are outside VeoLMS: see support/videoUploadStub.ts.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";
import {
  FOUR_PART_VIDEO_FILE,
  stubVideoUpload,
  VIDEO_FILE,
} from "./support/videoUploadStub";

async function chooseVideoInFirstLesson(
  page: Page,
  courseId: string,
  file: typeof VIDEO_FILE = VIDEO_FILE,
) {
  await page.goto(`/courses/${courseId}/edit/curriculum`);
  await page.getByText("1. Video lesson").click({ timeout: 90_000 });
  await page.getByLabel("Choose a video file").last().setInputFiles(file);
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
    parts: 1,
    storageAnswers: [503],
  });

  await chooseVideoInFirstLesson(page, course.id);

  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
  expect(stub.storageRequests()).toBe(2);
  expect(stub.started).toEqual({ whole: 0, inParts: 1 });
});

test("a small video goes up in one request, sent again by itself or by Retry", async ({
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
  // A server error is tried again by itself; the 400 after it is final.
  const stub = await stubVideoUpload(context, course.lessons[1]!.mediaId!, {
    storageAnswers: [503, 400],
  });

  await chooseVideoInFirstLesson(page, course.id);

  await expect(
    page.getByText("Storage upload failed with status 400.").first(),
  ).toBeVisible({ timeout: 60_000 });
  expect(stub.storageRequests()).toBe(2);
  await page.getByRole("button", { name: "Retry Upload" }).click();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
  expect(stub.storageRequests()).toBe(3);
  expect(stub.started).toEqual({ whole: 2, inParts: 0 });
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
    parts: 1,
    storageAnswers: [400],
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
    parts: 1,
    storageAnswers: [400],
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

/** Writes down every number the upload tray's bar shows, in order. */
async function watchUploadBar(page: Page) {
  await page.addInitScript(() => {
    const seen: number[] = [];
    (window as unknown as { __bar: number[] }).__bar = seen;
    new MutationObserver(() => {
      const bar = document.querySelector(
        '[aria-label="Video uploads"] [role="progressbar"]',
      );
      const value = Number(bar?.getAttribute("aria-valuenow"));
      if (bar && !Number.isNaN(value) && seen.at(-1) !== value)
        seen.push(value);
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-valuenow"],
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __bar: number[] }).__bar);
}

function expectNeverBack(numbers: number[]) {
  expect(numbers.length).toBeGreaterThan(1);
  expect(numbers, "the bar went back: " + numbers.join(", ")).toEqual(
    [...numbers].sort((a, b) => a - b),
  );
}

test("the bar never goes back when a part is sent again by itself", async ({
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
  // Parts 1 to 3 arrive at once; part 4 is half sent when storage refuses it.
  const stub = await stubVideoUpload(context, course.lessons[1]!.mediaId!, {
    parts: 4,
    slowPart: { part: 4, answers: [503], delayMs: 1_500 },
  });
  const barNumbers = await watchUploadBar(page);

  await chooseVideoInFirstLesson(page, course.id, FOUR_PART_VIDEO_FILE);

  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
  expectNeverBack(await barNumbers());
  expect(stub.started).toEqual({ whole: 0, inParts: 1 });
});

test("the bar never goes back after Retry either", async ({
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
  // Part 4 is refused for good after it was half sent; Retry then works.
  const stub = await stubVideoUpload(context, course.lessons[1]!.mediaId!, {
    parts: 4,
    slowPart: { part: 4, answers: [400], delayMs: 1_500 },
  });
  const barNumbers = await watchUploadBar(page);

  await chooseVideoInFirstLesson(page, course.id, FOUR_PART_VIDEO_FILE);

  await expect(
    page.getByText("Storage upload failed with status 400.").first(),
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Retry Upload" }).click();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
  expectNeverBack(await barNumbers());
  expect(stub.started).toEqual({ whole: 0, inParts: 1 });
});
