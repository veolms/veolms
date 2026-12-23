/**
 * A course's lock screen picture: staff add it on Basics, and a learner's
 * phone shows it with the lesson's name while the lesson plays.
 *
 * The test API keeps uploaded files in memory (fake-object-storage.ts): a
 * browser's upload to the link the API signed is handed to it here, bytes
 * included, since the API reads the picture's size from them. The image
 * pipeline is not running, so the CDN copies of an uploaded picture are
 * answered here (as in 34-course-edit-undo).
 */
import { crc32, deflateSync } from "node:zlib";
import type { BrowserContext, Page, Response } from "@playwright/test";

import { CONTROL_URL, PORTS } from "./support/ports";
import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

const CDN = `http://127.0.0.1:${PORTS.cdn}`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A plain PNG of the given size. */
function makePicture(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const pixels = Buffer.alloc((1 + width * 3) * height, 150);
  for (let y = 0; y < height; y += 1) pixels[y * (1 + width * 3)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const PICTURE = makePicture(1600, 1500);

/** Storage takes the upload; the CDN answers every picture copy. */
async function servePictures(context: BrowserContext) {
  await context.route("http://127.0.0.1:9/**", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const received = await fetch(`${CONTROL_URL}/storage/uploads`, {
        method: "POST",
        body: JSON.stringify({
          url: request.url(),
          base64: request.postDataBuffer()?.toString("base64"),
        }),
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

/** The picture's save, with a picture or (`removed`) without one. */
function pictureSaved(page: Page, removed: boolean): Promise<Response> {
  return page.waitForResponse((response) => {
    const request = response.request();
    if (request.method() !== "PATCH") return false;
    if (!/\/courses\/[^/]+\/basics$/u.test(new URL(response.url()).pathname)) {
      return false;
    }
    const body = request.postDataJSON() as { coverArtMediaId?: string | null };
    if (!("coverArtMediaId" in body)) return false;
    return (body.coverArtMediaId === null) === removed;
  });
}

const addButton = (page: Page) =>
  page.getByRole("button", { name: "Add lock screen picture" });

/** The row's ⋮ menu, there while it holds a picture. */
const rowMenu = (page: Page) =>
  page.getByRole("button", { name: "Lock screen picture", exact: true });

async function choosePicture(page: Page, name: string, buffer: Buffer) {
  await page
    .getByLabel("Upload lock screen picture")
    .setInputFiles({ name, mimeType: "image/png", buffer });
}

async function addPicture(page: Page) {
  const saved = pictureSaved(page, false);
  await choosePicture(page, "cover.png", PICTURE);
  await page.getByRole("button", { name: "Use picture" }).click();
  expect((await saved).status()).toBe(200);
  await expect(rowMenu(page)).toBeVisible();
}

async function removePicture(page: Page) {
  await rowMenu(page).click();
  await page
    .getByRole("menuitem", { name: "Remove lock screen picture" })
    .click();
}

/** What the phone's media controls are told about the page. */
function mediaControls(page: Page) {
  return page.evaluate(() => {
    const shown = navigator.mediaSession.metadata;
    return shown
      ? {
          title: shown.title,
          course: shown.artist,
          picture: shown.artwork[0]?.src ?? null,
        }
      : null;
  });
}

test("staff add a lock screen picture, undo its removal, then remove it", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const course = await academy.createCourse({ status: "draft" });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/basics`);
  await expect(addButton(page)).toBeVisible({ timeout: 90_000 });

  // One that is too small is refused with the reason, and nothing is sent.
  await choosePicture(page, "small.png", makePicture(1399, 1600));
  await expect(page.getByText(/too small \(1399 × 1600\)/u)).toBeVisible();
  await expect(rowMenu(page)).toBeHidden();

  await addPicture(page);
  await page.reload();
  await expect(rowMenu(page)).toBeVisible({ timeout: 60_000 });

  const undoMessage = page
    .getByRole("status")
    .filter({ hasText: "Lock screen picture removed" })
    .filter({ has: page.getByRole("button", { name: "Undo" }) });
  await removePicture(page);
  await expect(addButton(page)).toBeVisible();
  await undoMessage.getByRole("button", { name: "Undo" }).click();
  await expect(rowMenu(page)).toBeVisible();

  const removed = pictureSaved(page, true);
  await removePicture(page);
  expect((await removed).status()).toBe(200);
  await page.reload();
  await expect(addButton(page)).toBeVisible({ timeout: 60_000 });
});

/**
 * The app's side of the bridge, with the `media` function alone: it keeps
 * what each call said in `window.__nowPlaying`.
 */
async function installFakeApp(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const calls: unknown[] = [];
    w["__nowPlaying"] = calls;
    const listeners = new Set<(event: { data: string }) => void>();
    w["NativeBridge"] = {
      postMessage(raw: string) {
        const { type, id, operation, payload } = JSON.parse(raw);
        if (type !== "request") return;
        let result: unknown = null;
        if (operation === "init") {
          result = {
            protocolVersion: 1,
            bridgeVersion: "1",
            sessionId: payload?.sessionId ?? "fake-session",
            capabilities: [
              { path: "media", kind: "namespace" },
              { path: "media:setNowPlaying", kind: "function" },
            ],
          };
        } else if (payload?.path === "media:setNowPlaying") {
          calls.push(payload.args?.[0] ?? null);
        }
        const data = JSON.stringify({
          type: "reply",
          operation,
          id,
          status: "success",
          result,
        });
        setTimeout(() => listeners.forEach((listener) => listener({ data })));
      },
      addEventListener: (
        _type: string,
        listener: (event: { data: string }) => void,
      ) => listeners.add(listener),
      removeEventListener: (
        _type: string,
        listener: (event: { data: string }) => void,
      ) => listeners.delete(listener),
    };
  });
}

/** Everything the app was told, oldest first. */
const toldToApp = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __nowPlaying: unknown[] }).__nowPlaying,
  );

for (const place of ["browser", "app"] as const) {
  test(`in the ${place}, a playing lesson is shown with the course's picture until the player is closed`, async ({
    page,
    context,
    academy,
  }) => {
    test.setTimeout(240_000);
    await servePictures(context);
    const course = await academy.createCourse({
      title: "Lock screen journey",
      pricing: "free",
      // One lesson, so the short test video does not play on into the next.
      lessons: [{ title: "Breathing", preview: true }],
    });
    await academy.signInAsAdmin();
    await page.goto(`/courses/${course.id}/edit/basics`);
    await expect(addButton(page)).toBeVisible({ timeout: 90_000 });
    await addPicture(page);

    await context.clearCookies();
    await academy.signedInLearner();
    if (place === "app") await installFakeApp(page);
    const shown = async () =>
      place === "app"
        ? ((await toldToApp(page)).at(-1) ?? null)
        : mediaControls(page);
    const picture = expect.stringMatching(
      /^http.*\/public\/thumbnails\/[^/]+\/1280\.webp$/u,
    );
    const lesson =
      place === "app"
        ? {
            title: "Breathing",
            subtitle: "Lock screen journey",
            artworkUrl: picture,
          }
        : { title: "Breathing", course: "Lock screen journey", picture };

    await openLesson(page, course, 1);
    await expectVideoToPlay(page);
    await expect.poll(shown).toEqual(lesson);

    // The mini player plays on away from the lesson page.
    await page.getByRole("button", { name: /^Minimize/u }).click();
    const miniPlayer = page.getByRole("complementary", {
      name: "Mini player for Breathing",
    });
    await expect(miniPlayer).toBeVisible();
    expect(await shown()).toEqual(lesson);

    await miniPlayer
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await expect(miniPlayer).toBeHidden();
    await expect.poll(shown).toBeNull();
    // Never cleared in between: the picture would flash away.
    if (place === "app") {
      expect((await toldToApp(page)).slice(0, -1)).not.toContain(null);
    }
  });
}
