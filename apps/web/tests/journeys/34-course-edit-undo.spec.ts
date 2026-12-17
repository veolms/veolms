/**
 * Undo on the Edit Course page. Removing a banner or a "This course
 * includes" line waits about 8 seconds with an "Undo" message: Undo sends
 * nothing, the end of the wait or changing part sends the removal.
 *
 * The test API keeps uploaded files in memory (fake-object-storage.ts): a
 * browser's upload to the link the API signed is handed to it here. The
 * image pipeline is not running, so the CDN copies of an uploaded picture
 * are answered here with the picture itself (as in 28-lesson-thumbnail).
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

const BANNER = makePicture(1920, 640);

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
      body: BANNER,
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

/** The Undo message after a removal (not the top bar's save state). */
function undoMessage(page: Page, words: string) {
  return page
    .getByRole("status")
    .filter({ hasText: words })
    .filter({ has: page.getByRole("button", { name: "Undo" }) });
}

/** The banner's save, with a picture or (null) without one. */
function bannerSaved(page: Page, removed: boolean): Promise<Response> {
  return page.waitForResponse((response) => {
    const request = response.request();
    if (request.method() !== "PATCH") return false;
    if (!/\/courses\/[^/]+\/basics$/u.test(new URL(response.url()).pathname)) {
      return false;
    }
    const body = request.postDataJSON() as { bannerMediaId?: string | null };
    if (!("bannerMediaId" in body)) return false;
    return removed ? body.bannerMediaId === null : body.bannerMediaId !== null;
  });
}

async function uploadBanner(page: Page) {
  const saved = bannerSaved(page, false);
  await page.getByLabel("Upload banner").setInputFiles({
    name: "course-banner.png",
    mimeType: "image/png",
    buffer: BANNER,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  expect((await saved).status()).toBe(200);
  await expect(saveState(page, "All saved")).toBeVisible();
}

async function removeBanner(page: Page) {
  await page.getByRole("button", { name: "Banner", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove banner" }).click();
}

/** The banner row holds a banner: its ⋮ menu and "Replace" show. */
async function expectBanner(page: Page) {
  await expect(
    page.getByRole("button", { name: "Banner", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Add banner" })).toBeHidden();
}

test("a removed banner can be undone for a moment, then goes when the message ends or the part changes", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const course = await academy.createCourse({
    title: "Undo journey",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/basics`);
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible({
    timeout: 90_000,
  });

  await uploadBanner(page);
  await expect(page.getByText("course-banner.webp")).toBeVisible();

  // Undo sends nothing: after a reload the banner is still there.
  await removeBanner(page);
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible();
  await undoMessage(page, "Banner removed")
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(undoMessage(page, "Banner removed")).toBeHidden();
  await page.reload();
  await expectBanner(page);

  // The message ends: the removal is sent.
  const removed = bannerSaved(page, true);
  await removeBanner(page);
  await expect(undoMessage(page, "Banner removed")).toBeVisible();
  await expect(undoMessage(page, "Banner removed")).toBeHidden({
    timeout: 12_000,
  });
  expect((await removed).status()).toBe(200);
  await page.reload();
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible({
    timeout: 60_000,
  });

  // Changing part sends it at once.
  await uploadBanner(page);
  const sentOnLeave = bannerSaved(page, true);
  await removeBanner(page);
  await expect(undoMessage(page, "Banner removed")).toBeVisible();
  await partTab(page, "Pricing").click();
  expect((await sentOnLeave).status()).toBe(200);
  await page.goto(`/courses/${course.id}/edit/basics`);
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible({
    timeout: 60_000,
  });
});

/** The thumbnail's save, with a picture or (null) without one. */
function thumbnailSaved(page: Page, removed: boolean): Promise<Response> {
  return page.waitForResponse((response) => {
    const request = response.request();
    if (request.method() !== "PATCH") return false;
    if (!/\/courses\/[^/]+\/basics$/u.test(new URL(response.url()).pathname)) {
      return false;
    }
    const body = request.postDataJSON() as { thumbnailMediaId?: string | null };
    if (!("thumbnailMediaId" in body)) return false;
    return removed
      ? body.thumbnailMediaId === null
      : body.thumbnailMediaId !== null;
  });
}

test("after a failed thumbnail upload, a removal, a refused file and Undo, Try again cannot send the older file", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const course = await academy.createCourse({
    title: "Thumbnail retry journey",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/basics`);
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible({
    timeout: 90_000,
  });
  // The course card's own Try again (the top bar has one for every part).
  const cardTryAgain = page
    .getByRole("main")
    .getByRole("complementary")
    .getByRole("button", { name: "Try again" });

  // A saved thumbnail.
  const saved = thumbnailSaved(page, false);
  await page.getByLabel("Upload thumbnail").setInputFiles({
    name: "course-thumbnail.png",
    mimeType: "image/png",
    buffer: BANNER,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  expect((await saved).status()).toBe(200);
  await expect(saveState(page, "All saved")).toBeVisible();

  // Its replacement fails at storage: the saved one comes back, and the
  // failed file waits for Try again.
  await page.route("http://127.0.0.1:9/**", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, headers: CORS })
      : route.fallback(),
  );
  await page.getByLabel("Upload thumbnail").setInputFiles({
    name: "replacement-thumbnail.png",
    mimeType: "image/png",
    buffer: BANNER,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  await expect(cardTryAgain).toBeVisible({
    timeout: 60_000,
  });
  await page.unroute("http://127.0.0.1:9/**");

  // The creator removes the thumbnail, then picks a file that is too big.
  await page.getByRole("button", { name: "Remove thumbnail" }).click();
  await expect(undoMessage(page, "Thumbnail removed")).toBeVisible();
  await page.getByLabel("Upload thumbnail").setInputFiles({
    name: "too-big.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(11 * 1024 * 1024),
  });
  await expect(
    page.getByText("Thumbnail images must be 10 MB or smaller."),
  ).toBeVisible();

  // Undo brings the saved thumbnail back, but not the older failed file:
  // Try again would upload it in place of the refused one.
  await undoMessage(page, "Thumbnail removed")
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(undoMessage(page, "Thumbnail removed")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Remove thumbnail" }),
  ).toBeVisible();
  await expect(cardTryAgain).toBeHidden();
});

test("a removed course highlight can be undone for a moment, then goes when the message ends", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Highlights journey",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/extras`);

  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/courses\/[^/]+\/includes$/u.test(new URL(response.url()).pathname),
  );
  await page
    .getByRole("button", { name: "Priority support", exact: true })
    .click({ timeout: 90_000 });
  expect((await created).ok()).toBe(true);
  await page.getByRole("button", { name: "Edit Priority support" }).click();
  const updated = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      /\/courses\/[^/]+\/includes\/[^/]+$/u.test(
        new URL(response.url()).pathname,
      ),
  );
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Lifetime updates");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  expect((await updated).ok()).toBe(true);
  await expect(saveState(page, "All saved")).toBeVisible();

  // Undo sends nothing: after a reload the line is still there.
  const remove = page.getByRole("button", { name: "Remove Lifetime updates" });
  await remove.click();
  await expect(remove).toBeHidden();
  await undoMessage(page, "Lifetime updates")
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(remove).toBeVisible();
  await page.reload();
  await expect(remove).toBeVisible({ timeout: 60_000 });

  // The message ends: the line is deleted.
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      /\/courses\/[^/]+\/includes\/[^/]+$/u.test(
        new URL(response.url()).pathname,
      ),
  );
  await remove.click();
  await expect(undoMessage(page, "Lifetime updates")).toBeVisible();
  await expect(undoMessage(page, "Lifetime updates")).toBeHidden({
    timeout: 12_000,
  });
  expect((await deleted).ok()).toBe(true);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Write your own line" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(remove).toBeHidden();
});

test("with all ten highlights, one removed and a new one added at once are both kept", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Full highlights",
    status: "draft",
  });
  await academy.signInAsAdmin();
  // The most a course may have.
  for (let n = 1; n <= 10; n += 1) {
    const made = await context.request.post(
      `http://127.0.0.1:${PORTS.api}/v1/courses/${course.id}/includes`,
      { data: { text: `Highlight ${n}`, kind: "custom" } },
    );
    expect(made.ok()).toBe(true);
  }
  await page.goto(`/courses/${course.id}/edit/extras`);
  const lastLine = page.getByRole("button", { name: "Remove Highlight 10" });
  await lastLine.click({ timeout: 90_000 });
  await expect(undoMessage(page, "Highlight 10")).toBeVisible();

  // Added while the removal still waits behind its Undo message.
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/courses\/[^/]+\/includes$/u.test(new URL(response.url()).pathname),
  );
  await page
    .getByRole("button", { name: "Priority support", exact: true })
    .click();
  expect((await created).ok()).toBe(true);
  await expect(
    page.getByRole("button", { name: "Edit Priority support" }),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Edit Priority support" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(lastLine).toBeHidden();
});

test("a ready-made highlight is picked with one click and taken off with a second", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse({
    title: "Picked highlights",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/extras`);

  const option = page.getByRole("button", {
    name: "In-depth lectures",
    exact: true,
  });
  await expect(option).toHaveAttribute("aria-pressed", "false", {
    timeout: 90_000,
  });
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/courses\/[^/]+\/includes$/u.test(new URL(response.url()).pathname),
  );
  await option.click();
  expect((await created).ok()).toBe(true);
  await expect(option).toHaveAttribute("aria-pressed", "true");
  const line = page.getByRole("button", { name: "Remove In-depth lectures" });
  await expect(line).toBeVisible();

  // The second click takes the line off, with Undo; the option stays.
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      /\/courses\/[^/]+\/includes\/[^/]+$/u.test(
        new URL(response.url()).pathname,
      ),
  );
  await option.click();
  await expect(option).toHaveAttribute("aria-pressed", "false");
  await expect(line).toBeHidden();
  await expect(undoMessage(page, "In-depth lectures")).toBeVisible();
  await expect(undoMessage(page, "In-depth lectures")).toBeHidden({
    timeout: 12_000,
  });
  expect((await deleted).ok()).toBe(true);

  await page.reload();
  await expect(option).toHaveAttribute("aria-pressed", "false", {
    timeout: 60_000,
  });
  await expect(line).toBeHidden();
});

test("a new course has no highlights", async ({ page, context, academy }) => {
  test.setTimeout(180_000);
  await academy.signInAsAdmin();
  // Made as the "New course" button makes it.
  const made = await context.request.post(
    `http://127.0.0.1:${PORTS.api}/v1/courses`,
    { data: { title: "No highlights yet" } },
  );
  expect(made.ok()).toBe(true);
  const courseId = ((await made.json()) as { data: { id: string } }).data.id;

  const lines = await context.request.get(
    `http://127.0.0.1:${PORTS.api}/v1/courses/${courseId}/includes`,
  );
  expect(lines.ok()).toBe(true);
  expect(
    ((await lines.json()) as { data: { items: unknown[] } }).data.items,
  ).toEqual([]);

  await page.goto(`/courses/${courseId}/edit/extras`);
  await expect(page.getByText("Nothing picked yet")).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByRole("button", {
      name: "Certificate of completion",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "false");
});

test("an own option shows on the creator's other course, and clicking adds it", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const first = await academy.createCourse({
    title: "Own option made here",
    status: "draft",
  });
  const second = await academy.createCourse({
    title: "Own option used here",
    status: "draft",
  });
  await academy.signInAsAdmin();
  // The admin is shared by every journey: a title of this run's own.
  const title = `Live Q&A ${Date.now() % 100_000}`;

  await page.goto(`/courses/${first.id}/edit/extras`);
  await page
    .getByRole("button", { name: "Write your own line" })
    .click({ timeout: 90_000 });
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page
    .getByRole("textbox", { name: "Line under it", exact: true })
    .fill("Ask the instructor every Sunday");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/course-include-options"),
  );
  await page.getByRole("button", { name: "Save option" }).click();
  const savedResponse = await saved;
  expect(savedResponse.ok()).toBe(true);
  const optionId = ((await savedResponse.json()) as { data: { id: string } })
    .data.id;
  let cleanupStatus = 0;
  try {
    await useOwnOptionOnSecondCourse(page, title, second.id);
  } finally {
    // The admin is shared by every journey: its options are kept to 30.
    const cleanup = await page.request.delete(
      `http://127.0.0.1:${PORTS.api}/v1/course-include-options/${optionId}`,
    );
    cleanupStatus = cleanup.status();
  }
  // Checked only after the journey itself passed, so a failure above is
  // the one reported.
  expect(cleanupStatus, "the option written here was deleted").toBe(200);
});

async function useOwnOptionOnSecondCourse(
  page: Page,
  title: string,
  secondId: string,
) {
  const option = page.getByRole("button", { name: title, exact: true });
  // Writing it does not put it on this course.
  await expect(option).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByRole("button", { name: `Remove ${title}` }),
  ).toHaveCount(0);

  await page.goto(`/courses/${secondId}/edit/extras`);
  await expect(option).toHaveAttribute("aria-pressed", "false", {
    timeout: 90_000,
  });
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/courses\/[^/]+\/includes$/u.test(new URL(response.url()).pathname),
  );
  await option.click();
  expect((await created).ok()).toBe(true);
  await expect(option).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(
    page.getByRole("button", { name: `Remove ${title}` }),
  ).toBeVisible({ timeout: 60_000 });
}

test("a thumbnail picture being framed in one course is dropped when the page moves to another course", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const first = await academy.createCourse({
    title: "First course",
    status: "draft",
  });
  const second = await academy.createCourse({
    title: "Second course",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${second.id}/edit/basics`);
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible({
    timeout: 90_000,
  });

  await page.getByLabel("Upload thumbnail").setInputFiles({
    name: "course-thumbnail.png",
    mimeType: "image/png",
    buffer: BANNER,
  });
  const adjust = page.getByRole("dialog", { name: "Adjust your thumbnail" });
  await expect(adjust).toBeVisible();

  // Browser Back to the other course, with the Adjust box still open.
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().includes("/basics")) {
      saves.push(request.url());
    }
  });
  await page.evaluate((path) => {
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, `/courses/${first.id}/edit/basics`);

  await expect(adjust).toBeHidden();
  await page.waitForTimeout(1_500);
  expect(saves.filter((url) => url.includes(first.id))).toEqual([]);
});
