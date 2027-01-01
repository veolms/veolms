/**
 * Publishing from the Edit Course page. A draft that cannot be published
 * says why beside "Publish course"; its checklist opens the part where the
 * problem is fixed. Published, a learner opens the course; unpublished, the
 * course leaves the learners' course list.
 *
 * The test API keeps uploaded files in memory (fake-object-storage.ts): a
 * browser's upload to the link the API signed is handed to it here. The
 * image pipeline is not running, so the CDN copies of an uploaded picture
 * are answered here with the picture itself (as in 34-course-edit-undo).
 */
import { deflateSync } from "node:zlib";
import type { BrowserContext, Page } from "@playwright/test";

import { CONTROL_URL, PORTS } from "./support/ports";
import {
  expect,
  openCoursePage,
  openSecondBrowser,
  test,
} from "./support/test";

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

const THUMBNAIL = makePicture(1280, 720);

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
      body: THUMBNAIL,
    }),
  );
}

function partTab(page: Page, name: string) {
  return page.getByRole("tab", { name, exact: true });
}

/** The top bar's save words. */
function saveState(page: Page, words: string) {
  return page
    .getByRole("status", { name: "Save state" })
    .getByText(words, { exact: true });
}

test("a draft says what to fix before Publish, the checklist opens that part, and once fixed a learner can open the course", async ({
  page,
  context,
  academy,
  browser,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const course = await academy.createCourse({
    title: "Publish journey",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/publish`);

  // Publish is off, and the reason sits beside it.
  const publish = page.getByRole("button", { name: "Publish course" });
  await expect(page.getByText("Fix the 1 thing below first.")).toBeVisible({
    timeout: 90_000,
  });
  await expect(publish).toBeDisabled();
  await expect(publish).toHaveAccessibleDescription(
    "Fix the 1 thing below first.",
  );

  // The checklist's row opens the part where the thumbnail is added.
  await page.getByRole("button", { name: "Open Basics" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/basics$`, "u"),
  );
  const thumbnailSaved = page.waitForResponse((response) => {
    const request = response.request();
    if (request.method() !== "PATCH") return false;
    if (!/\/courses\/[^/]+\/basics$/u.test(new URL(response.url()).pathname)) {
      return false;
    }
    const body = request.postDataJSON() as { thumbnailMediaId?: string | null };
    return typeof body.thumbnailMediaId === "string";
  });
  await page.getByLabel("Upload thumbnail").setInputFiles({
    name: "course-thumbnail.png",
    mimeType: "image/png",
    buffer: THUMBNAIL,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  expect((await thumbnailSaved).status()).toBe(200);
  await expect(saveState(page, "All saved")).toBeVisible();

  await partTab(page, "Publish").click();
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText("Fix the 1 thing below first.")).toBeHidden();
  await expect(publish).toBeEnabled();
  await publish.click();
  const publishDialog = page.getByRole("dialog", { name: "Publish course" });
  await publishDialog
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 3, name: "Published", exact: true }),
  ).toBeVisible();

  const learner = await openSecondBrowser(
    browser,
    await academy.createLearner(),
  );
  await openCoursePage(learner.page, course);
  await expect(
    learner.page
      .getByRole("heading", { name: "Publish journey" })
      .filter({ visible: true })
      .first(),
  ).toBeVisible({ timeout: 60_000 });
  await learner.context.close();
});

test("unpublishing a course takes it out of the learners' course list", async ({
  page,
  academy,
  browser,
}) => {
  test.setTimeout(180_000);
  // A tag of their own in the titles, to find both by searching.
  const tag = `list${Date.now().toString(36)}`;
  const unpublished = `Unpublish journey ${tag}`;
  const stays = `Still listed ${tag}`;
  const course = await academy.createCourse({
    title: unpublished,
    status: "published",
  });
  // A second course that stays published: once it shows, the results are in.
  await academy.createCourse({ title: stays, status: "published" });
  const learner = await openSecondBrowser(
    browser,
    await academy.createLearner(),
  );
  // The list loads a page at a time. Searching for the tag puts both courses
  // on one page, so a course that is not shown is not in the list at all.
  const searchCourses = async () => {
    await learner.page.goto("/courses");
    await learner.page.getByPlaceholder("Search courses...").fill(tag);
  };
  await searchCourses();
  await expect(
    learner.page.getByText(unpublished).filter({ visible: true }).first(),
  ).toBeVisible({ timeout: 60_000 });

  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/publish`);
  await page
    .getByRole("button", { name: "Unpublish", exact: true })
    .click({ timeout: 90_000 });
  await page.getByRole("button", { name: "Hold to Unpublish" }).focus();
  await page.keyboard.down("Enter");
  await expect(
    page.getByRole("heading", { level: 3, name: "Draft", exact: true }),
  ).toBeVisible();
  await page.keyboard.up("Enter");

  await searchCourses();
  await expect(
    learner.page.getByText(stays).filter({ visible: true }).first(),
  ).toBeVisible({ timeout: 60_000 });
  await expect(learner.page.getByText(unpublished)).toHaveCount(0);
  await learner.context.close();
});
