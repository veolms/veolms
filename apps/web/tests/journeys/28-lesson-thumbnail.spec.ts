/**
 * A lesson's own picture. Staff add one on the lesson card in the course
 * editor; a learner's player shows it in place of the video's automatic
 * frame; staff remove it and the card is back to the frame.
 *
 * The test API keeps uploaded files in memory (fake-object-storage.ts): a
 * browser's upload to the link the API signed is handed to it here. The
 * image pipeline is not running, so the CDN copies of an uploaded picture
 * are answered here with the picture itself.
 */
import type { BrowserContext, Page } from "@playwright/test";

import { CONTROL_URL, PORTS } from "./support/ports";
import { expect, openLesson, test, type TestCourse } from "./support/test";

/** A 2×2 red PNG. */
const TEST_PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDK+mmyAAAAABJRU5ErkJggg==",
  "base64",
);

const CDN = `http://127.0.0.1:${PORTS.cdn}`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

/** Storage takes the upload; the CDN answers every picture copy. */
async function servePictures(context: BrowserContext) {
  await context.route("http://127.0.0.1:9/**", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const received = await fetch(`${CONTROL_URL}/storage/uploads`, {
        method: "POST",
        body: JSON.stringify({ url: request.url() }),
      });
      await route.fulfill({ status: received.ok ? 200 : 500, headers: CORS });
      return;
    }
    await route.fulfill({ status: 200, headers: CORS });
  });
  await context.route(`${CDN}/public/thumbnails/**`, (route) =>
    route.fulfill({
      status: 200,
      headers: { ...CORS, "Content-Type": "image/png" },
      body: TEST_PICTURE,
    }),
  );
}

async function openLessonCard(page: Page, course: TestCourse) {
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await page.getByText("1. Arrays").click({ timeout: 90_000 });
}

test("staff add a lesson's own picture, learners see it in place of the video's frame, and staff remove it", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(180_000);
  await servePictures(context);
  const course = await academy.createCourse({
    title: "Data Structures",
    pricing: "free",
    lessons: [{ title: "Arrays", preview: true }],
  });
  const videoId = course.lessons[0]!.mediaId!;
  await academy.signInAsAdmin();

  // The card starts with the video's frame.
  await openLessonCard(page, course);
  await expect(page.getByText("Frame from the video")).toBeVisible();

  const saved = page.waitForResponse(
    (response) =>
      /\/lessons\/[^/]+$/u.test(new URL(response.url()).pathname) &&
      response.request().method() === "PATCH",
  );
  await page.getByLabel("Upload custom thumbnail").setInputFiles({
    name: "arrays.png",
    mimeType: "image/png",
    buffer: TEST_PICTURE,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  const patch = await saved;
  expect(patch.status()).toBe(200);
  const pictureId = (
    patch.request().postDataJSON() as {
      thumbnailMediaId: string;
    }
  ).thumbnailMediaId;
  await expect(page.getByText("Custom thumbnail")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove", exact: true }),
  ).toBeVisible();

  // Saved with the lesson: still there after a reload.
  await openLessonCard(page, course);
  await expect(page.getByText("Custom thumbnail")).toBeVisible();

  // A learner whose video cannot load keeps the lesson's picture behind
  // the message: the lesson's own, not the video's frame.
  await context.route(`${CDN}/videos/${videoId}/**`, (route) =>
    route.fulfill({ status: 404, headers: CORS }),
  );
  const learner = await academy.signedInLearner("pictures");
  await academy.giveCourse(learner, course);
  const ownPicture = page.waitForRequest((request) =>
    request.url().startsWith(`${CDN}/public/thumbnails/${pictureId}/`),
  );
  await openLesson(page, course, 1);
  await ownPicture;
  await expect(
    page.getByText(/This video isn.t available right now/u),
  ).toBeVisible({ timeout: 60_000 });

  // Staff remove it; the card is back to the frame.
  await academy.signInAsAdmin();
  await openLessonCard(page, course);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Frame from the video")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add Thumbnail" }),
  ).toBeVisible();
  await openLessonCard(page, course);
  await expect(page.getByText("Frame from the video")).toBeVisible();
});

test("on the Edit lesson page a file that is not a picture is refused with a message and the thumbnail stays", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const course = await academy.createCourse({
    title: "Data Structures",
    pricing: "free",
    lessons: [{ title: "Arrays", preview: true }],
  });
  const lesson = course.lessons[0]!;
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${lesson.id}?part=content`,
  );

  // The lesson already has a picture of its own (waits for Save at the top).
  await page.getByLabel("Upload custom thumbnail").setInputFiles({
    name: "arrays.png",
    mimeType: "image/png",
    buffer: TEST_PICTURE,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  await expect(page.getByText("Custom thumbnail")).toBeVisible({
    timeout: 120_000,
  });
  const saved = page.waitForResponse(
    (response) =>
      /\/lessons\/[^/]+$/u.test(new URL(response.url()).pathname) &&
      response.request().method() === "PATCH",
    { timeout: 120_000 },
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText("Custom thumbnail")).toBeVisible();

  // A text file is not a picture: the page says so and keeps the picture.
  await page.getByLabel("Upload custom thumbnail").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  await expect(
    page.getByText("Pick a picture file: PNG, JPG, WebP or GIF."),
  ).toBeVisible();
  await expect(page.getByText("Custom thumbnail")).toBeVisible();
});
