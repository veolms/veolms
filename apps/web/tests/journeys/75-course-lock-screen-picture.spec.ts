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
import { randomUUID } from "node:crypto";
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

/** Adds a picture; returns its id. */
async function addPicture(page: Page): Promise<string> {
  const saved = pictureSaved(page, false);
  await choosePicture(page, "cover.png", PICTURE);
  await page.getByRole("button", { name: "Use picture" }).click();
  const answer = await saved;
  expect(answer.status()).toBe(200);
  await expect(rowMenu(page)).toBeVisible();
  const sent = answer.request().postDataJSON() as { coverArtMediaId: string };
  return sent.coverArtMediaId;
}

/** The page's next read of this course. */
const courseRead = (page: Page, courseId: string) =>
  page.waitForResponse((response) =>
    response.url().endsWith(`/courses/${courseId}/editor`),
  );

/** Someone else changed the course: back on the page, it is read again. */
async function readCourseAgain(page: Page, courseId: string) {
  const read = courseRead(page, courseId);
  await page.evaluate(() => dispatchEvent(new Event("visibilitychange")));
  await (await read).finished();
}

/** Starts an upload from this page that storage keeps waiting. */
async function startSlowUpload(page: Page): Promise<() => void> {
  let letThrough = () => {};
  const held = new Promise<void>((resolve) => (letThrough = resolve));
  await page.route("http://127.0.0.1:9/**", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.fallback();
  });
  const started = page.waitForRequest((request) => request.method() === "PUT");
  await choosePicture(page, "slow.png", PICTURE);
  await page.getByRole("button", { name: "Use picture" }).click();
  await started;
  return letThrough;
}

async function removePicture(page: Page) {
  const historyState = () =>
    page.evaluate(() => JSON.stringify(window.history.state));
  const before = await historyState();
  await rowMenu(page).click();
  await page
    .getByRole("menuitem", { name: "Remove lock screen picture" })
    .click();
  // An open menu is a step in the browser's history, taken back just after it
  // closes. A page opened before that would be left again at once.
  await expect.poll(historyState).toBe(before);
}

/**
 * Waits until the page, its Undo wait over, has asked the course which
 * picture it has now; a removal would be sent right after. Nothing else may
 * be reading this course when it is called.
 */
async function removalLookedUp(page: Page, courseId: string) {
  const answer = await courseRead(page, courseId);
  await answer.finished();
  await page.waitForTimeout(1_000);
}

/**
 * The mini player shows a moment before the app has left the lesson page. A
 * reload in that moment reloads the lesson, which opens the full player.
 */
const expectLessonPageLeft = (page: Page) =>
  expect(page).not.toHaveURL(/\/learn\//u);

/** Goes there as a link in the app does: without loading the page anew. */
const goInApp = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState(null, "", to);
    dispatchEvent(new PopStateEvent("popstate", { state: null }));
  }, path);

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

  let removalsSent = 0;
  page.on("request", (request) => {
    if (request.method() !== "PATCH") return;
    const body = request.postDataJSON() as { coverArtMediaId?: string | null };
    if (body.coverArtMediaId === null) removalsSent += 1;
  });
  const undoMessage = page
    .getByRole("status")
    .filter({ hasText: "Lock screen picture removed" })
    .filter({ has: page.getByRole("button", { name: "Undo" }) });
  await removePicture(page);
  await expect(addButton(page)).toBeVisible();
  await undoMessage.getByRole("button", { name: "Undo" }).click();
  await expect(rowMenu(page)).toBeVisible();
  // Longer than the message waits before it sends the removal.
  await page.waitForTimeout(9_000);
  expect(removalsSent).toBe(0);

  const removed = pictureSaved(page, true);
  await removePicture(page);
  expect((await removed).status()).toBe(200);
  await page.reload();
  await expect(addButton(page)).toBeVisible({ timeout: 60_000 });
});

test("a removal or an upload never reaches the course opened next", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const [edited, next] = await Promise.all(
    [1, 2].map(() => academy.createCourse({ status: "draft" })),
  );
  const basics = (course: typeof edited) =>
    `/courses/${course!.id}/edit/basics`;
  await academy.signInAsAdmin();
  for (const course of [next, edited]) {
    await page.goto(basics(course));
    await expect(addButton(page)).toBeVisible({ timeout: 90_000 });
    await addPicture(page);
  }

  // Removed on one course; the other is opened while Undo is still shown.
  const removed = pictureSaved(page, true);
  await removePicture(page);
  await expect(addButton(page)).toBeVisible();
  await goInApp(page, basics(next));
  await expect(rowMenu(page)).toBeVisible();
  const answer = await removed;
  expect(answer.url()).toContain(edited!.id);
  expect(answer.status()).toBe(200);
  await page.reload();
  await expect(rowMenu(page)).toBeVisible({ timeout: 60_000 });

  // The same for an upload: left behind, it is given up.
  await page.goto(basics(edited));
  await expect(addButton(page)).toBeVisible({ timeout: 60_000 });
  const letThrough = await startSlowUpload(page);
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH") saves.push(request.url());
  });
  await goInApp(page, basics(next));
  await expect(rowMenu(page)).toBeVisible();
  letThrough();
  await page.waitForTimeout(3_000);
  expect(saves).toEqual([]);
});

test("going back and forth between two courses shows each picture row once", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const [one, two] = await Promise.all(
    [1, 2].map(() => academy.createCourse({ status: "draft" })),
  );
  await academy.signInAsAdmin();
  await page.goto(`/courses/${one!.id}/edit/basics`);
  const title = page.getByRole("textbox", { name: /title/iu }).first();
  await expect(title).toHaveValue(one!.title, { timeout: 90_000 });
  // From the second visit on, a course opens at once, without loading.
  for (const course of [two, one, two, one]) {
    await goInApp(page, `/courses/${course!.id}/edit/basics`);
    await expect(title).toHaveValue(course!.title);
    await expect(addButton(page)).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Add banner" })).toHaveCount(
      1,
    );
  }
});

test("a removal leaves the picture someone else added in the meantime", async ({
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
  await addPicture(page);
  const colleague = await context.newPage();
  await colleague.goto(`/courses/${course.id}/edit/basics`);
  await expect(rowMenu(colleague)).toBeVisible({ timeout: 60_000 });

  const removals: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH") removals.push(request.url());
  });
  await removePicture(page);
  await expect(addButton(page)).toBeVisible();
  await addPicture(colleague);
  await readCourseAgain(page, course.id);
  await expect(rowMenu(page)).toBeVisible();
  await page.waitForTimeout(9_000);
  expect(removals).toEqual([]);
  await expect(rowMenu(page)).toBeVisible();

  // Undo shows the picture the course has now, not the one removed.
  await removePicture(page);
  const third = await addPicture(colleague);
  await readCourseAgain(page, course.id);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(`img[src*="${third}"]`)).toBeVisible();

  // The same once this page has gone on to another course.
  const other = await academy.createCourse({ status: "draft" });
  await removePicture(page);
  await goInApp(page, `/courses/${other.id}/edit/basics`);
  await expect(addButton(page)).toBeVisible();
  const lookedUp = removalLookedUp(page, course.id);
  await addPicture(colleague);
  await lookedUp;
  expect(removals).toEqual([]);

  // And once it has come back to the course before the removal is sent.
  await page.goto(`/courses/${course.id}/edit/basics`);
  await expect(rowMenu(page)).toBeVisible({ timeout: 60_000 });
  const letThrough = await startSlowUpload(colleague);
  await removePicture(page);
  await goInApp(page, `/courses/${other.id}/edit/basics`);
  await expect(addButton(page)).toBeVisible();
  const replaced = pictureSaved(colleague, false);
  letThrough();
  const replacement = await replaced;
  expect(replacement.status()).toBe(200);
  const { coverArtMediaId: newest } = replacement.request().postDataJSON() as {
    coverArtMediaId: string;
  };
  await goInApp(page, `/courses/${course.id}/edit/basics`);
  await expect(rowMenu(page)).toBeVisible();
  await readCourseAgain(page, course.id);
  await expect(page.locator(`img[src*="${newest}"]`)).toBeVisible();
  // The removal is decided once its message ends.
  await expect(page.getByRole("button", { name: "Undo" })).toBeHidden({
    timeout: 20_000,
  });
  await page.waitForTimeout(2_000);
  expect(removals).toEqual([]);
  await expect(page.locator(`img[src*="${newest}"]`)).toBeVisible();

  // One this page has not heard of yet is shown instead.
  await removePicture(page);
  const unseen = await addPicture(colleague);
  await expect(page.locator(`img[src*="${unseen}"]`)).toBeVisible({
    timeout: 15_000,
  });
  expect(removals).toEqual([]);
});

test("a picture removed right after it was added stays removed", async ({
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

  // The page has not read the course again yet when it is removed.
  let letThrough = () => {};
  const held = new Promise<void>((resolve) => (letThrough = resolve));
  await page.route(/\/courses\/[^/]+\/editor$/u, async (route) => {
    await held;
    await route.fallback();
  });
  await addPicture(page);
  const removed = pictureSaved(page, true);
  await removePicture(page);
  letThrough();
  expect((await removed).status()).toBe(200);
  await page.reload();
  await expect(addButton(page)).toBeVisible({ timeout: 60_000 });
});

test("a cancelled replacement leaves Undo working and shows the picture the course has", async ({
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
  await addPicture(page);
  const cancel = page.getByRole("button", { name: "Cancel upload" });

  await removePicture(page);
  const letFirstThrough = await startSlowUpload(page);
  await cancel.click();
  await expect(addButton(page)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rowMenu(page)).toBeVisible();
  letFirstThrough();

  // Someone else replaces it while a second replacement is being sent.
  const colleague = await context.newPage();
  await colleague.goto(`/courses/${course.id}/edit/basics`);
  await expect(rowMenu(colleague)).toBeVisible({ timeout: 60_000 });
  const letSecondThrough = await startSlowUpload(page);
  const theirs = await addPicture(colleague);
  await readCourseAgain(page, course.id);
  await cancel.click();
  await expect(page.locator(`img[src*="${theirs}"]`)).toBeVisible();
  letSecondThrough();
});

test("a banner and a lock screen picture that finish together are both saved", async ({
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

  const letThrough = await startSlowUpload(page);
  const bannerStarted = page.waitForRequest((r) => r.method() === "PUT");
  await page.getByLabel("Upload banner").setInputFiles({
    name: "wide.png",
    mimeType: "image/png",
    buffer: PICTURE,
  });
  await page.getByRole("button", { name: "Use picture" }).click();
  await bannerStarted;
  const answers: number[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "PATCH")
      answers.push(response.status());
  });
  letThrough();
  await expect.poll(() => answers).toEqual([200, 200]);
  await page.reload();
  await expect(rowMenu(page)).toBeVisible({ timeout: 60_000 });
  await expect(
    page.getByRole("button", { name: "Banner", exact: true }),
  ).toBeVisible();
});

test("a thumbnail waiting for the banner is saved after another course is opened", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  await servePictures(context);
  const [edited, next] = await Promise.all(
    [1, 2].map(() => academy.createCourse({ status: "draft" })),
  );
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/courses/${edited!.id}/edit/basics`);
  await expect(addButton(page)).toBeVisible({ timeout: 90_000 });

  // The banner's save is held, so the thumbnail's waits behind it.
  let letThrough = () => {};
  const held = new Promise<void>((resolve) => (letThrough = resolve));
  await page.route(/\/courses\/[^/]+\/basics$/u, async (route) => {
    await held;
    await route.fallback();
  });
  const answers: [string, number][] = [];
  page.on("response", (response) => {
    if (response.request().method() !== "PATCH") return;
    const id = /courses\/([^/]+)/u.exec(response.url())![1]!;
    answers.push([id, response.status()]);
  });
  const file = { name: "wide.png", mimeType: "image/png", buffer: PICTURE };
  const bannerSent = page.waitForRequest((r) => r.method() === "PATCH");
  await page.getByLabel("Upload banner").setInputFiles(file);
  await page.getByRole("button", { name: "Use picture" }).click();
  await bannerSent;

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Upload thumbnail/u }).click();
  await (await chooser).setFiles(file);
  const ready = page.waitForResponse(`${CDN}/public/thumbnails/**`);
  await page.getByRole("button", { name: "Use picture" }).click();
  await ready;
  // It can no longer be cancelled once it waits for its turn to be saved.
  await expect(
    page.getByRole("button", { name: "Cancel upload" }),
  ).toBeHidden();

  await goInApp(page, `/courses/${next!.id}/edit/basics`);
  await expect(addButton(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add banner" })).toBeVisible();
  letThrough();
  await expect
    .poll(() => answers)
    .toEqual([
      [edited!.id, 200],
      [edited!.id, 200],
    ]);
  await page.goto(`/courses/${edited!.id}/edit/basics`);
  await expect(
    page.getByRole("button", { name: "Change thumbnail" }),
  ).toBeVisible({ timeout: 60_000 });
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

const lastTitle = async (page: Page) =>
  ((await toldToApp(page)).at(-1) as { title?: string } | null | undefined)
    ?.title;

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

test("a mini player brought back after a reload names its lesson only if it may play", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Lock screen journey",
    pricing: "free",
    lessons: [{ title: "Breathing", preview: true }],
  });
  await academy.signedInLearner();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  await page.getByRole("button", { name: /^Minimize/u }).click();
  const miniPlayer = page.getByRole("complementary", {
    name: "Mini player for Breathing",
  });
  await expect(miniPlayer).toBeVisible();
  await expectLessonPageLeft(page);

  await page.reload();
  await expect(miniPlayer).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(async () => (await mediaControls(page))?.title)
    .toBe("Breathing");

  // The learner has lost the lesson since, or it is no longer published. The
  // tab's own copy of the answer (kept for ten minutes) is gone.
  for (const [status, code] of [
    [403, "FORBIDDEN"],
    [404, "COURSE_NOT_FOUND"],
  ] as const) {
    await context.route("**/playback-bootstrap*", (route) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify({
          success: false,
          statusCode: status,
          error: { code, message: "This lesson cannot be watched." },
        }),
      }),
    );
    const refused = page.waitForResponse(
      (response) =>
        response.url().includes("/playback-bootstrap") &&
        response.status() === status,
      { timeout: 30_000 },
    );
    await page.evaluate((prefix) => {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith(prefix)) sessionStorage.removeItem(key);
      }
    }, "veolms-playback-bootstrap:");
    await page.reload();
    await refused;
    await expect(miniPlayer).toBeVisible({ timeout: 60_000 });
    // Long enough for a name to be given, had one been.
    await page.waitForTimeout(2_000);
    expect(await mediaControls(page), code).toBeNull();
  }
});

test("going to a lesson of another course never clears the phone's controls", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const [first, second] = await Promise.all(
    ["Breathing", "Stretching"].map((title) =>
      academy.createCourse({
        title: `${title} course`,
        pricing: "free",
        lessons: [{ title, preview: true }],
      }),
    ),
  );
  await academy.signedInLearner();
  await installFakeApp(page);
  await openLesson(page, first!, 1);
  await expectVideoToPlay(page);
  await expect.poll(() => lastTitle(page)).toBe("Breathing");

  // The course is slow to load: the video is known before the lesson's name.
  await context.route(
    (url) =>
      new RegExp(
        `/courses/(?:${second!.slug}|${second!.id})/(?:overview|curriculum)`,
        "u",
      ).test(url.pathname),
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.continue();
    },
  );
  await goInApp(page, `/learn/${second!.slug}/lecture-1`);
  await expect
    .poll(() => lastTitle(page), { timeout: 30_000 })
    .toBe("Stretching");
  expect(await toldToApp(page)).not.toContain(null);
});

test("a lesson without a video clears the phone's controls only once that is certain", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const [first, second] = await Promise.all(
    ["Breathing", "Stretching"].map((title) =>
      academy.createCourse({
        title: `${title} course`,
        pricing: "free",
        lessons: [{ title, preview: true }],
      }),
    ),
  );
  await academy.signedInLearner();
  await installFakeApp(page);
  await openLesson(page, first!, 1);
  await expectVideoToPlay(page);
  await expect.poll(() => lastTitle(page)).toBe("Breathing");

  // The course is slow to load. Until it is there, "no video" can still mean
  // an audio lesson, which plays.
  let courseArrives = () => {};
  const held = new Promise<void>((resolve) => (courseArrives = resolve));
  const ofSecond = (url: URL) =>
    url.pathname.includes(second!.slug) || url.pathname.includes(second!.id);
  await context.route(
    (url) => ofSecond(url) && /\/(?:overview|curriculum)$/u.test(url.pathname),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  await context.route(
    (url) => ofSecond(url) && url.pathname.endsWith("/playback-bootstrap"),
    (route) =>
      route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({
          success: false,
          statusCode: 404,
          error: { code: "MEDIA_NOT_FOUND", message: "No video." },
        }),
      }),
  );
  const refused = page.waitForResponse(
    (response) =>
      response.url().includes("/playback-bootstrap") &&
      response.status() === 404,
  );
  await goInApp(page, `/learn/${second!.slug}/lecture-1`);
  await refused;
  // Long enough to be cleared, had it been.
  await page.waitForTimeout(1_500);
  expect(await toldToApp(page)).not.toContain(null);

  courseArrives();
  await expect
    .poll(async () => (await toldToApp(page)).at(-1), { timeout: 30_000 })
    .toBeNull();
});

test("opening a lesson from a mini player brought back after a reload never clears the phone's controls", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const [course, other] = await Promise.all(
    ["Breathing", "Stretching"].map((title) =>
      academy.createCourse({
        title: `${title} course`,
        pricing: "free",
        lessons: [{ title, preview: true }],
      }),
    ),
  );
  await academy.signedInLearner();
  await installFakeApp(page);
  await openLesson(page, course!, 1);
  await expectVideoToPlay(page);
  const miniPlayer = page.getByRole("complementary", {
    name: "Mini player for Breathing",
  });
  const bringBack = async () => {
    await page.getByRole("button", { name: /^Minimize/u }).click();
    await expect(miniPlayer).toBeVisible();
    await expectLessonPageLeft(page);
    await page.reload();
    await expect(miniPlayer).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => lastTitle(page)).toBe("Breathing");
  };

  // Its own lesson, known at once.
  await bringBack();
  await goInApp(page, `/learn/${course!.slug}/lecture-1`);
  await expect(miniPlayer).toBeHidden();
  await expectVideoToPlay(page);
  const told = await toldToApp(page);
  expect(told).not.toContain(null);
  expect(told.at(-1)).toMatchObject({ title: "Breathing" });

  // Another one, still to be fetched when the mini player closes.
  await bringBack();
  await context.route(
    (url) =>
      url.pathname.includes(other!.slug) || url.pathname.includes(other!.id),
    async (route) => {
      if (route.request().resourceType() === "fetch") {
        await new Promise((resolve) => setTimeout(resolve, 1_500));
      }
      await route.continue();
    },
  );
  await goInApp(page, `/learn/${other!.slug}/lecture-1`);
  await expect
    .poll(async () => (await toldToApp(page)).at(-1), { timeout: 30_000 })
    .toMatchObject({ title: "Stretching" });
  expect(await toldToApp(page)).not.toContain(null);
});

test("a picture is not blamed when the crop dialog could not load, and choosing it again works", async ({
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

  const dialogFile = "**/PictureAdjustDialog*";
  await context.route(dialogFile, (route) => route.abort());
  await choosePicture(page, "cover.png", PICTURE);
  await expect(page.getByText(/^The picture editor could not/u)).toBeVisible();
  // What is wrong with the picture itself is still said.
  await choosePicture(page, "small.png", makePicture(1399, 1600));
  await expect(page.getByText(/too small \(1399 × 1600\)/u)).toBeVisible();

  await context.unroute(dialogFile);
  await addPicture(page);
});

test("a lesson whose video is missing is not named", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Lock screen journey",
    pricing: "free",
    lessons: [{ title: "Breathing", preview: true }],
  });
  await academy.signedInLearner();
  await context.route(`${CDN}/**`, (route) =>
    route.fulfill({ status: 404, headers: CORS }),
  );
  await openLesson(page, course, 1);
  await expect(
    page.getByText("This video isn't available right now"),
  ).toBeVisible({ timeout: 90_000 });
  await expect.poll(() => mediaControls(page)).toBeNull();

  // Tried again once the video is back, it plays and is named.
  await context.unroute(`${CDN}/**`);
  await page.getByRole("button", { name: "Try again" }).click();
  await expectVideoToPlay(page);
  await expect
    .poll(async () => (await mediaControls(page))?.title)
    .toBe("Breathing");
});

test("without its own picture, a course shows its thumbnail, unless that is a protected one", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Lock screen journey",
    pricing: "free",
    lessons: [{ title: "Breathing", preview: true }],
  });
  await academy.signedInLearner();
  const folder = `${CDN}/public/thumbnails/${randomUUID()}`;
  let thumbnail: object = {};
  await context.route(
    /\/courses\/[^/]+\/(?:curriculum|overview)(?:\?|$)/u,
    async (route) => {
      const response = await route.fetch();
      const answer = (await response.json()) as { data: { course: object } };
      Object.assign(answer.data.course, thumbnail);
      await route.fulfill({ response, json: answer });
    },
  );
  const play = async () => {
    await openLesson(page, course, 1);
    await expectVideoToPlay(page);
    await expect
      .poll(async () => (await mediaControls(page))?.title)
      .toBe("Breathing");
    return (await mediaControls(page))?.picture;
  };

  thumbnail = {
    thumbnailUrl: `${folder}/full.webp`,
    thumbnailSrcSet: [480, 960].map((width) => ({
      url: `${folder}/${width}.webp`,
      width,
      height: (width * 9) / 16,
    })),
  };
  expect(await play()).toBe(`${folder}/960.webp`);

  // Its address is good for a while only, and another one in every answer.
  thumbnail = {
    thumbnailUrl: `${CDN}/protected/thumbnails/one/original.png?t=token`,
    thumbnailSrcSet: [],
  };
  expect(await play()).toBeNull();
});
