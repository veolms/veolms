/**
 * Adding a video to a lesson that has none, on the Edit lesson page and on
 * the curriculum's lesson card: the chosen file stays chosen, "Upload video"
 * shows, the video attaches to the lesson and is still there after a reload,
 * and a card whose upload is running is not closed by opening other cards.
 *
 * Storage and transcoding are outside VeoLMS: the real API saves the lesson,
 * only the multipart transfer is answered here, with an asset that is already
 * queued (the same stand-in 07-phased-video.spec.ts uses).
 */
import type { BrowserContext } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const CORS = {
  "access-control-allow-origin": `http://127.0.0.1:${PORTS.web}`,
  "access-control-allow-credentials": "true",
};

/**
 * Answers the upload of a new video with `mediaId`. While `hold` is not
 * released, the upload cannot start.
 */
async function answerUploadWith(
  context: BrowserContext,
  mediaId: string,
  hold?: Promise<void>,
) {
  await context.route("**/media/multipart/start", async (route) => {
    await hold;
    await route.fulfill({
      headers: CORS,
      json: {
        success: true,
        data: { mediaAssetId: mediaId, partSize: 1024, totalParts: 1 },
      },
    });
  });
  await context.route(`**/media/${mediaId}/multipart/parts`, (route) =>
    route.fulfill({
      headers: CORS,
      json: {
        success: true,
        data: {
          parts: [
            {
              partNumber: 1,
              url: `http://127.0.0.1:${PORTS.web}/test-video-part`,
            },
          ],
        },
      },
    }),
  );
  await context.route("**/test-video-part", (route) =>
    route.fulfill({ status: 200, body: "" }),
  );
  await context.route(`**/media/${mediaId}/multipart/complete`, (route) =>
    route.fulfill({
      headers: CORS,
      json: { success: true, data: { status: "uploaded" } },
    }),
  );
}

const VIDEO_FILE = {
  name: "new-lesson.mp4",
  mimeType: "video/mp4",
  buffer: Buffer.from("test video"),
};

test("staff add a video to an empty lesson on the Edit lesson page, and it is still there after a reload", async ({
  page,
  context,
  academy,
}) => {
  // The Edit lesson page is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "New video lesson", video: "none" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  const lessonId = course.lessons[0]!.id;
  await academy.signInAsAdmin();
  await answerUploadWith(context, course.lessons[1]!.mediaId!);

  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}`);
  const chooser = page.getByLabel("Choose a video file").first();
  await chooser.waitFor({ state: "attached", timeout: 90_000 });
  await chooser.setInputFiles(VIDEO_FILE);

  const upload = page.getByRole("button", {
    name: "Upload video",
    exact: true,
  });
  await expect(upload).toBeVisible();
  await upload.click();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible({ timeout: 90_000 });
});

test("a lesson card keeps its running upload while other cards are opened", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    status: "draft",
    lessons: [
      { title: "Uploading lesson", video: "none" },
      { title: "Second lesson", video: "none" },
      { title: "Third lesson", video: "none" },
      { title: "Fourth lesson", video: "none" },
      { title: "Queued media fixture", video: "queued" },
    ],
  });
  await academy.signInAsAdmin();
  let releaseUpload: () => void = () => {};
  const hold = new Promise<void>((resolve) => {
    releaseUpload = resolve;
  });
  await answerUploadWith(context, course.lessons[4]!.mediaId!, hold);

  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await page.getByText("1. Uploading lesson").click({ timeout: 90_000 });
  await page.getByLabel("Choose a video file").last().setInputFiles(VIDEO_FILE);
  await page.getByRole("button", { name: "Upload video", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cancel upload" }),
  ).toBeVisible();

  // Close the card and open three others: only the last three stay open.
  await page.getByText("1. Uploading lesson").click();
  for (const title of [
    "2. Second lesson",
    "3. Third lesson",
    "4. Fourth lesson",
  ]) {
    await page.getByText(title).click();
  }

  // The first card still holds its upload.
  await page.getByText("1. Uploading lesson").click();
  await expect(
    page.getByRole("button", { name: "Cancel upload" }),
  ).toBeVisible();

  releaseUpload();
  await expect(
    page.getByText("Processing", { exact: true }).first(),
  ).toBeVisible();
});
