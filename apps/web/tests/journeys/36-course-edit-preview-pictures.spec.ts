/**
 * The Edit Course page's "Preview as learner" shows the course's own
 * pictures. Staff upload a thumbnail and a banner on Basics; the preview's
 * course header shows the banner in a wide window and the thumbnail on a
 * phone, as the learner's course page does. (It once showed a plain
 * gradient: the preview's copy of the course dropped both addresses.)
 *
 * The test API keeps uploaded files in memory (fake-object-storage.ts): a
 * browser's upload to the link the API signed is handed to it here. The
 * image pipeline is not running, so the CDN copies of an uploaded picture
 * are answered here with the picture itself (as in 34-course-edit-undo).
 */
import { deflateSync } from "node:zlib";
import type { BrowserContext, Page, Response } from "@playwright/test";

import { CONTROL_URL, PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const CDN = `http://127.0.0.1:${PORTS.cdn}`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A plain teal PNG of the given size. */
function makePicture(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = 20;
    row[2 + x * 3] = 150;
    row[3 + x * 3] = 140;
  }
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const PICTURE = makePicture(1280, 720);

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
      body: PICTURE,
    }),
  );
}

/** The top bar's save words. */
function saveState(page: Page, words: string) {
  return page
    .getByRole("status", { name: "Save state" })
    .getByText(words, { exact: true });
}

/** Basics saved with a picture in the given field. */
function pictureSaved(
  page: Page,
  field: "thumbnailMediaId" | "bannerMediaId",
): Promise<Response> {
  return page.waitForResponse((response) => {
    const request = response.request();
    if (request.method() !== "PATCH") return false;
    if (!/\/courses\/[^/]+\/basics$/u.test(new URL(response.url()).pathname)) {
      return false;
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    return typeof body[field] === "string";
  });
}

test("the course preview shows the uploaded banner and thumbnail", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const title = "Preview pictures journey";
  const course = await academy.createCourse({ title, status: "published" });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/courses/${course.id}/edit/basics`);
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible({
    timeout: 90_000,
  });

  // The thumbnail is added on the course card: its picture is the button.
  const thumbnailSaved = pictureSaved(page, "thumbnailMediaId");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Upload thumbnail/ }).click();
  await (
    await chooser
  ).setFiles({
    name: "course-thumbnail.png",
    mimeType: "image/png",
    buffer: PICTURE,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  expect((await thumbnailSaved).status()).toBe(200);
  await expect(saveState(page, "All saved")).toBeVisible();
  // The card's picture now holds the thumbnail, so its button changes it.
  await expect(
    page.getByRole("button", { name: "Change thumbnail" }),
  ).toBeVisible();

  const bannerSaved = pictureSaved(page, "bannerMediaId");
  await page.getByLabel("Upload banner").setInputFiles({
    name: "course-banner.png",
    mimeType: "image/png",
    buffer: PICTURE,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  expect((await bannerSaved).status()).toBe(200);
  await expect(saveState(page, "All saved")).toBeVisible();

  // Opened again, the editor reads the saved course and its picture addresses.
  let saved: { bannerUrl?: string | null; thumbnailUrl?: string | null } = {};
  page.on("response", (response) => {
    if (response.request().method() !== "GET") return;
    const path = new URL(response.url()).pathname;
    if (!path.endsWith(`/courses/${course.id}/editor`)) return;
    response
      .json()
      // The API wraps its answers in `data`.
      .then((body: { data?: { course?: typeof saved } }) => {
        if (body.data?.course) saved = body.data.course;
      })
      .catch(() => {}); // a fetch the reload cut short
  });
  await page.reload();
  await expect.poll(() => saved.bannerUrl, { timeout: 90_000 }).toBeTruthy();
  expect(saved.thumbnailUrl).toBeTruthy();
  const bannerUrl = saved.bannerUrl;

  await page
    .getByRole("button", { name: "Preview as learner" })
    .click({ timeout: 90_000 });
  const header = page.getByRole("region", { name: title }).first();
  await expect(header).toBeVisible();

  // Wide: the course's banner is the header's picture, loaded.
  const banner = header.locator(`img[src="${bannerUrl}"]`);
  await expect(banner).toBeVisible();
  await expect
    .poll(() => banner.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // A phone: the course's thumbnail sits at the top of the header.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    header.getByRole("img", { name: `Preview thumbnail for ${title}` }),
  ).toBeVisible();
});
