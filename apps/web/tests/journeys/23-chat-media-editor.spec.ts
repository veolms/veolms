import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Locator, Page, Request, Route } from "@playwright/test";

import { PORTS } from "./support/ports";
import { Academy, expect, test } from "./support/test";

/** The 12-second test video as one file (the lessons play it in parts). */
const VIDEO_DIRECTORY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../api/test/journeys/video/360p",
);
function testVideo(): Buffer {
  const parts = readdirSync(VIDEO_DIRECTORY)
    .filter((name) => name.endsWith(".m4s"))
    .sort();
  return Buffer.concat(
    ["init.mp4", ...parts].map((name) =>
      readFileSync(path.join(VIDEO_DIRECTORY, name)),
    ),
  );
}

const API = `http://127.0.0.1:${PORTS.api}/v1`;

interface SentFile {
  kind: string;
  name: string;
  mimeType: string;
  width?: number;
  height?: number;
  durationMs?: number;
  bytes: Buffer;
}

interface Sent {
  files: SentFile[];
  messages: { body: string; attachmentIds: string[] }[];
  /** The file store refuses uploads while this is on. */
  storeDown: boolean;
}

function answer(route: Route, request: Request, data: unknown) {
  return route.fulfill({
    status: 200,
    headers: {
      "access-control-allow-origin": request.headers().origin ?? "*",
      "access-control-allow-credentials": "true",
    },
    json: { success: true, statusCode: 200, data },
  });
}

/**
 * The tests have no file store, so what would go to it is kept here: each
 * file exactly as uploaded, and the messages that carry them.
 */
async function keepWhatIsSent(page: Page): Promise<Sent> {
  const sent: Sent = { files: [], messages: [], storeDown: false };
  const started = new Map<string, Omit<SentFile, "bytes">>();
  const finished = new Map<string, SentFile>();
  await page.route(/\/v1\/chat\/rooms\/[^/]+\/uploads$/u, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const id = crypto.randomUUID();
    const file = request.postDataJSON() as Omit<SentFile, "bytes">;
    started.set(id, file);
    return answer(route, request, {
      uploadId: id,
      uploadUrl: `${new URL(page.url()).origin}/test-file-store/${id}`,
      headers: { "Content-Type": file.mimeType },
      viaApi: false,
    });
  });
  await page.route(/\/test-file-store\//u, async (route) => {
    const request = route.request();
    if (sent.storeDown) return route.fulfill({ status: 503, body: "" });
    const id = request.url().split("/").at(-1)!;
    finished.set(id, {
      ...started.get(id)!,
      bytes: request.postDataBuffer() ?? Buffer.alloc(0),
    });
    return route.fulfill({ status: 200, body: "" });
  });
  await page.route(/\/v1\/chat\/uploads\/[^/]+\/complete$/u, async (route) => {
    const request = route.request();
    const id = /uploads\/([^/]+)\/complete/u.exec(request.url())![1]!;
    const file = finished.get(id)!;
    sent.files.push(file);
    return answer(route, request, {
      attachment: {
        id,
        kind: file.kind,
        name: file.name,
        mimeType: file.mimeType,
        size: file.bytes.length,
        width: file.width ?? null,
        height: file.height ?? null,
        durationMs: file.durationMs ?? null,
        waveform: null,
        url: `/v1/chat/uploads/${id}`,
      },
    });
  });
  await page.route(/\/v1\/chat\/rooms\/[^/]+\/messages$/u, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const body = request.postDataJSON() as Sent["messages"][number];
    if (!body.attachmentIds) return route.fallback();
    sent.messages.push(body);
    // The server would look for the files in the store; it is enough that
    // the message was sent with them.
    return route.fulfill({
      status: 503,
      headers: {
        "access-control-allow-origin": request.headers().origin ?? "*",
        "access-control-allow-credentials": "true",
      },
      json: { success: false, statusCode: 503, message: "No store in tests" },
    });
  });
  return sent;
}

async function openChat(page: Page, academy: Academy, title = "Photo Course") {
  const course = await academy.createCourse({
    title,
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const body = await created.text();
  expect(created.ok(), body).toBe(true);
  const roomId = (JSON.parse(body) as { data: { room: { id: string } } }).data
    .room.id;
  await page.goto(`/chat/${roomId}`);
  await expect(
    page.getByRole("textbox", { name: "Type a message" }),
  ).toBeVisible();
  return keepWhatIsSent(page);
}

interface Photo {
  name: string;
  width: number;
  height: number;
  /** See-through, with a red circle in the middle. */
  transparent?: boolean;
}

/** Photos (left half blue, right half orange) picked as on a computer. */
async function pickPhotos(page: Page, photos: Photo[]) {
  const files = [];
  for (const photo of photos) {
    const base64 = await page.evaluate(
      ({ width, height, transparent }) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d")!;
        if (transparent) {
          context.fillStyle = "#ee3333";
          context.beginPath();
          context.arc(width / 2, height / 2, width * 0.3, 0, 7);
          context.fill();
        } else {
          context.fillStyle = "#3060c0";
          context.fillRect(0, 0, width, height);
          context.fillStyle = "#e08030";
          context.fillRect(width / 2, 0, width / 2, height);
        }
        return canvas.toDataURL("image/png").split(",")[1]!;
      },
      { ...photo },
    );
    files.push({
      name: photo.name,
      mimeType: "image/png",
      buffer: Buffer.from(base64, "base64"),
    });
  }
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Photos & videos" }).click();
  await (await chooser).setFiles(files);
  await expect(sendScreen(page)).toBeVisible();
  await expect(page.getByRole("toolbar")).toBeVisible();
}

const sendScreen = (page: Page) =>
  page.getByRole("region", { name: "Files to send" });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** The colour of a sent picture at a place (0 to 1 across and down). */
async function colourAt(page: Page, file: SentFile, x: number, y: number) {
  return page.evaluate(
    async ({ base64, type, x, y }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type }));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const [r, g, b, a] = context.getImageData(
        Math.min(bitmap.width - 1, Math.round(x * bitmap.width)),
        Math.min(bitmap.height - 1, Math.round(y * bitmap.height)),
        1,
        1,
      ).data;
      return { r: r!, g: g!, b: b!, a: a! };
    },
    { base64: file.bytes.toString("base64"), type: file.mimeType, x, y },
  );
}

/** A picture's own size, read from the sent file. */
async function sizeOf(page: Page, file: SentFile) {
  return page.evaluate(
    async ({ base64, type }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type }));
      return [bitmap.width, bitmap.height];
    },
    { base64: file.bytes.toString("base64"), type: file.mimeType },
  );
}

/** Drags a finger or mouse across the photo (0 to 1 across and down). */
async function dragOn(
  page: Page,
  target: Locator,
  from: [number, number],
  to: [number, number],
) {
  const box = (await target.boundingBox())!;
  const at = ([x, y]: [number, number]) =>
    [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 12 });
  await page.mouse.up();
}

async function waitForSent(sent: Sent, messages = 1) {
  await expect
    .poll(() => sent.messages.length, { timeout: 30_000 })
    .toBe(messages);
}

test("a photo is drawn on, undone, drawn on again and sent with its caption", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  await pickPhotos(page, [{ name: "board.png", width: 1200, height: 800 }]);
  await button(page, "Draw").click();
  await button(page, "Green").click();
  const photo = page.getByRole("img", { name: "board.png" });
  await dragOn(page, photo, [0.1, 0.25], [0.9, 0.25]);
  await expect(button(page, "Undo")).toBeEnabled();

  await button(page, "Undo").click();
  await expect(button(page, "Undo")).toBeDisabled();
  await button(page, "Redo").click();
  await dragOn(page, photo, [0.1, 0.75], [0.9, 0.75]);
  await page.keyboard.press("Control+z");
  await button(page, "Done").click();

  await button(page, "HD quality").click();
  await page.getByRole("textbox", { name: "Type a message" }).fill("Our board");
  await button(page, "Send").click();
  await waitForSent(sent);

  expect(sent.messages[0]!.body).toBe("Our board");
  const [file] = sent.files;
  expect(await sizeOf(page, file!)).toEqual([1200, 800]);
  const line = await colourAt(page, file!, 0.3, 0.25);
  expect(line.g).toBeGreaterThan(150);
  expect(line.r).toBeLessThan(110);
  // The second line was undone: the photo's blue is there.
  const undone = await colourAt(page, file!, 0.3, 0.75);
  expect(undone.b).toBeGreaterThan(150);
  expect(undone.g).toBeLessThan(130);
  await expect(sendScreen(page)).toHaveCount(0);
});

test("a caption written while the photo's screen opens keeps every word, in order", async ({
  page,
  academy,
}) => {
  // The screen's code comes late, as on a slow connection.
  let arrive = () => {};
  const late = new Promise<void>((resolve) => (arrive = resolve));
  await page.route("**/src/chat/media-editor/index.ts*", async (route) => {
    await late;
    await route.continue();
  });
  const sent = await openChat(page, academy);
  const caption = page.getByRole("textbox", { name: "Type a message" });
  await caption.click();
  await page.keyboard.insertText("Our board");
  const picked = pickPhotos(page, [
    { name: "board.png", width: 120, height: 80 },
  ]);
  await expect(
    page.getByRole("status", { name: "Opening the preview" }),
  ).toBeVisible();

  // Nobody presses on the box again: the words go where the cursor is.
  await page.keyboard.insertText(" for");
  await expect(caption).toHaveValue("Our board for");
  arrive();
  await picked;
  await page.keyboard.insertText(" today");
  await expect(caption).toHaveValue("Our board for today");
  await page.keyboard.press("Enter");
  await waitForSent(sent);
  expect(sent.messages[0]!.body).toBe("Our board for today");
});

test("a photo is turned and cropped square; HD keeps its pixels", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  await pickPhotos(page, [{ name: "wide.png", width: 3000, height: 1800 }]);
  await button(page, "Crop and rotate").click();
  await button(page, "Rotate right").click();
  await page.getByRole("tab", { name: "Square" }).click();
  await button(page, "Done").click();
  await button(page, "HD quality").click();
  await button(page, "Send").click();
  await waitForSent(sent);

  const [file] = sent.files;
  expect([file!.width, file!.height]).toEqual([1800, 1800]);
  expect(await sizeOf(page, file!)).toEqual([1800, 1800]);
  // Turned clockwise, the left half is on top.
  expect((await colourAt(page, file!, 0.5, 0.2)).b).toBeGreaterThan(150);
  expect((await colourAt(page, file!, 0.5, 0.8)).r).toBeGreaterThan(180);
});

test("each photo keeps its own edits, and they are sent in their order", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  await pickPhotos(page, [
    { name: "first.png", width: 900, height: 600 },
    { name: "second.png", width: 600, height: 900 },
  ]);
  await page.getByRole("button", { name: /^Show first\.png/u }).click();
  await button(page, "Crop and rotate").click();
  await button(page, "Rotate left").click();
  await button(page, "Done").click();

  await page.getByRole("button", { name: /^Show second\.png/u }).click();
  // Nothing was done to this one.
  await expect(button(page, "Undo")).toBeDisabled();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(
    page.getByRole("button", { name: /^Show second\.png, 1 of 2/u }),
  ).toBeVisible();
  await button(page, "Send").click();
  await waitForSent(sent);

  expect(sent.messages[0]!.attachmentIds).toHaveLength(2);
  expect(sent.files.map((file) => [file.width, file.height])).toEqual([
    [600, 900],
    [600, 900],
  ]);
  expect(sent.files[0]!.name).toContain("second");
  // The first photo, turned left: its right half (orange) is on top.
  expect((await colourAt(page, sent.files[1]!, 0.5, 0.2)).r).toBeGreaterThan(
    180,
  );
});

test("text and an emoji are put on a photo and taken off again", async ({
  page,
  academy,
}) => {
  await openChat(page, academy);
  await pickPhotos(page, [{ name: "card.png", width: 1000, height: 700 }]);
  const onPicture = page
    .getByRole("list", { name: "On the picture" })
    .getByRole("listitem");

  await button(page, "Text").click();
  await page
    .getByRole("textbox", { name: "Text on the picture" })
    .fill("Well done");
  await button(page, "Done").click();
  await expect(onPicture).toHaveCount(1);
  await expect(onPicture).toContainText("Well done");

  await button(page, "Add emoji").click();
  await page
    .getByRole("dialog", { name: "Emoji" })
    .getByText("😀")
    .first()
    .click();
  await expect(onPicture).toHaveCount(2);
  await page.keyboard.press("Delete");
  await expect(onPicture).toHaveCount(1);
  // A text opened and left empty is not put on.
  await button(page, "Text").click();
  await button(page, "Done").click();
  await expect(onPicture).toHaveCount(1);
});

test("what is covered is gone from the sent photo, and from its details", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  await pickPhotos(page, [{ name: "letter.png", width: 1200, height: 900 }]);
  await button(page, "Blur").click();
  await button(page, "Cover").click();
  await button(page, "Done").click();
  await button(page, "Send").click();
  await waitForSent(sent);
  const covered = await colourAt(page, sent.files[0]!, 0.5, 0.5);
  expect(Math.max(covered.r, covered.g, covered.b)).toBeLessThan(20);
});

test("a see-through picture stays see-through", async ({ page, academy }) => {
  const sent = await openChat(page, academy);
  await pickPhotos(page, [
    { name: "logo.png", width: 800, height: 800, transparent: true },
  ]);
  await button(page, "Filters and adjustments").click();
  await button(page, "Vivid filter").click();
  await button(page, "Done").click();
  await button(page, "Send").click();
  await waitForSent(sent);
  expect((await colourAt(page, sent.files[0]!, 0.02, 0.02)).a).toBe(0);
  expect((await colourAt(page, sent.files[0]!, 0.5, 0.5)).a).toBe(255);
});

test("closing asks first, keeps everything on Cancel, and Escape steps out one thing at a time", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  await pickPhotos(page, [{ name: "keep.png", width: 900, height: 600 }]);
  const discard = page.getByRole("dialog", {
    name: "Discard unsent message?",
  });
  await button(page, "Shapes").click();
  await button(page, "Star").click();
  const selection = page.getByRole("group", { name: /^Star\./u });
  await expect(selection).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(selection).toHaveCount(0);
  await expect(button(page, "Done")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "Done")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Cancel" }).click();
  await expect(discard).toHaveCount(0);
  await expect(button(page, "Undo")).toBeEnabled();

  await button(page, "Close").click();
  await discard.getByRole("button", { name: "Discard" }).click();
  await expect(sendScreen(page)).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Type a message" }),
  ).toBeVisible();
  expect(sent.messages).toEqual([]);
});

test("an upload that fails is tried again with the edits; the original never goes", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  sent.storeDown = true;
  await pickPhotos(page, [{ name: "retry.png", width: 1000, height: 800 }]);
  await button(page, "Blur").click();
  await button(page, "Cover").click();
  await button(page, "Done").click();
  await button(page, "Send").click();
  const retry = button(page, "Retry");
  await expect(retry).toBeVisible({ timeout: 30_000 });
  expect(sent.files).toEqual([]);

  sent.storeDown = false;
  await retry.click();
  await waitForSent(sent);
  const covered = await colourAt(page, sent.files[0]!, 0.5, 0.5);
  expect(Math.max(covered.r, covered.g, covered.b)).toBeLessThan(20);
});

test("edits that can't be applied stop the message instead of sending the photo as it was", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  await pickPhotos(page, [{ name: "secret.png", width: 1000, height: 800 }]);
  await button(page, "Blur").click();
  await button(page, "Cover").click();
  await button(page, "Done").click();
  // This device can write no picture any more (out of memory).
  await page.evaluate(() => {
    const device = window as unknown as { recover: () => void };
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    const post = Worker.prototype.postMessage;
    HTMLCanvasElement.prototype.toBlob = function (done) {
      done(null);
    };
    Worker.prototype.postMessage = () => {
      throw new Error("Out of memory");
    };
    device.recover = () => {
      HTMLCanvasElement.prototype.toBlob = toBlob;
      Worker.prototype.postMessage = post;
    };
  });
  await button(page, "Send").click();
  await expect(page.getByText(/^Not sent: your edits/u)).toBeVisible({
    timeout: 30_000,
  });
  expect(sent.files).toEqual([]);
  expect(sent.messages).toEqual([]);

  await page.evaluate(() =>
    (window as unknown as { recover: () => void }).recover(),
  );
  await button(page, "Retry").click();
  await waitForSent(sent);
  const covered = await colourAt(page, sent.files[0]!, 0.5, 0.5);
  expect(Math.max(covered.r, covered.g, covered.b)).toBeLessThan(20);
});

test("picked photos and their edits wait while another chat is open", async ({
  page,
  academy,
}) => {
  await openChat(page, academy, "Course With A Draft");
  await pickPhotos(page, [{ name: "draft.png", width: 900, height: 600 }]);
  await button(page, "Shapes").click();
  await button(page, "Heart").click();
  await button(page, "Done").click();

  await page.getByText("Claude", { exact: true }).first().click();
  await expect(sendScreen(page)).toHaveCount(0);
  await page.getByText("Course With A Draft", { exact: true }).first().click();
  await expect(sendScreen(page)).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "On the picture" })
      .getByText("Select Heart"),
  ).toBeAttached();
  await expect(button(page, "Undo")).toBeEnabled();
});

test("a video is trimmed and sent without its sound", async ({
  page,
  academy,
}) => {
  const sent = await openChat(page, academy);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Photos & videos" }).click();
  await (
    await chooser
  ).setFiles([
    { name: "clip.mp4", mimeType: "video/mp4", buffer: testVideo() },
  ]);
  const start = page.getByRole("slider", { name: "Start of the clip" });
  // The handles wait until it is known that this browser can cut the video.
  await expect(start).toBeEnabled({ timeout: 30_000 });
  await start.focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("Shift+ArrowRight");
  await page.getByRole("slider", { name: "End of the clip" }).focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Shift+ArrowLeft");
  await button(page, "Send without sound").click();
  await button(page, "Send").click();
  await waitForSent(sent);

  const [file] = sent.files;
  const clip = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const video = document.createElement("video");
    video.src = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = reject;
    });
    const sound = await new AudioContext()
      .decodeAudioData(bytes.buffer.slice(0))
      .then(
        () => true,
        () => false,
      );
    return { seconds: video.duration, sound };
  }, file!.bytes.toString("base64"));
  expect(clip.seconds).toBeGreaterThan(4.5);
  expect(clip.seconds).toBeLessThan(5.6);
  expect(clip.sound).toBe(false);
});
