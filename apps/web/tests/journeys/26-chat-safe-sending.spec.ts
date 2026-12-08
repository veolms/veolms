import type { BrowserContext, Page } from "@playwright/test";

import {
  API,
  decodedSeconds,
  FAKE_MICROPHONE,
  keepChatFiles,
  serverMessages,
  serverVoiceMessages,
} from "./support/chatFiles";
import { PORTS } from "./support/ports";
import { Academy, expect, test } from "./support/test";

test.use(FAKE_MICROPHONE);

let chats = 0;

async function openGroupChat(page: Page, academy: Academy) {
  chats += 1;
  const title = `Outbox Course ${chats}`;
  const course = await academy.createCourse({ title, pricing: "free" });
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
  return { roomId, title };
}

/** A tick on a message in the open chat (not in the chat list). */
const tick = (page: Page, title: string, name: "Sending" | "Sent") =>
  page
    .getByRole("region", { name: title, exact: true })
    .getByRole("img", { name, exact: true });

async function startRecording(page: Page) {
  await page.getByRole("button", { name: "Record voice message" }).click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toBeVisible();
  await page.waitForTimeout(1_500);
}

const waiting = (page: Page) => page.getByText(/^Waiting for connection/u);

async function expectOneVoiceMessage(page: Page, roomId: string) {
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 45_000,
    })
    .toBe(1);
  const [voice] = await serverVoiceMessages(page, roomId);
  expect(await decodedSeconds(page, voice!.attachments[0]!.id)).toBeGreaterThan(
    1,
  );
}

/**
 * The line to the server goes dead (no answer at all), as when the
 * connection drops, though the browser still says it is online. (Taking
 * the whole browser offline also breaks the test web server's own page
 * loading.) Answers the call that brings it back.
 */
async function cutTheLine(context: BrowserContext) {
  const cut = new RegExp(
    String.raw`^http://127\.0\.0\.1:(9|${PORTS.api})/`,
    "u",
  );
  await context.route(cut, (route) => route.abort("internetdisconnected"));
  return () => context.unroute(cut);
}

/** The app opened again, on its home page: what was on its way goes. */
async function openAppAgain(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto("/");
  return page;
}

test("a voice message sent with no connection waits, survives closing the tab, and goes once when the app is back", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const { roomId, title } = await openGroupChat(page, academy);
  await startRecording(page);
  const reconnect = await cutTheLine(context);
  await page.getByRole("button", { name: "Send voice message" }).click();

  await expect(waiting(page)).toBeVisible({ timeout: 30_000 });
  await expect(tick(page, title, "Sending")).toBeVisible();
  await expect(tick(page, title, "Sent")).toHaveCount(0);
  expect(await serverVoiceMessages(page, roomId)).toEqual([]);

  // The tab is closed with no connection; the connection comes back later.
  await page.close();
  await reconnect();
  const again = await openAppAgain(context);
  await expectOneVoiceMessage(again, roomId);

  // Opening the chat shows it sent, once; nothing goes twice.
  await again.goto(`/chat/${roomId}`);
  await expect(
    again.getByRole("button", { name: "Play voice message" }),
  ).toHaveCount(1);
  await expect(waiting(again)).toHaveCount(0);
  await again.waitForTimeout(3_000);
  expect(await serverVoiceMessages(again, roomId)).toHaveLength(1);
});

test("a tab closed in the middle of an upload sends the voice message once, never shown as sent before", async ({
  page,
  context,
  academy,
}) => {
  const store = await keepChatFiles(context);
  const { roomId, title } = await openGroupChat(page, academy);
  store.holdUploads = true;
  const uploading = page.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      request.url().startsWith("http://127.0.0.1:9/"),
  );
  await startRecording(page);
  await page.getByRole("button", { name: "Send voice message" }).click();
  await uploading;
  await expect(tick(page, title, "Sending")).toBeVisible();
  await expect(tick(page, title, "Sent")).toHaveCount(0);
  expect(await serverVoiceMessages(page, roomId)).toEqual([]);

  await page.close();
  store.holdUploads = false;
  const again = await openAppAgain(context);
  await expectOneVoiceMessage(again, roomId);
  await again.waitForTimeout(3_000);
  expect(await serverVoiceMessages(again, roomId)).toHaveLength(1);
});

test("when the server saved the message but its answer was lost, the retry is the same message, not a second one", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const { roomId, title } = await openGroupChat(page, academy);
  let lost = 0;
  await page.route(/\/v1\/chat\/rooms\/[^/]+\/messages$/u, async (route) => {
    if (route.request().method() !== "POST" || lost > 0) {
      await route.fallback();
      return;
    }
    lost += 1;
    // The server gets it and saves it; the answer never arrives.
    await route.fetch();
    await route.abort("connectionreset");
  });
  await startRecording(page);
  await page.getByRole("button", { name: "Send voice message" }).click();

  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length)
    .toBe(1);
  // It tries again by itself and is then shown as sent, once.
  await expect(
    page.getByRole("button", { name: "Play voice message" }),
  ).toHaveCount(1, { timeout: 45_000 });
  await expect(waiting(page)).toHaveCount(0);
  await expect(tick(page, title, "Sending")).toHaveCount(0);
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(1);
});

test("a photo sent with no connection waits and goes by itself when the connection is back", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const { roomId, title } = await openGroupChat(page, academy);
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const draw = canvas.getContext("2d")!;
    draw.fillStyle = "#3060c0";
    draw.fillRect(0, 0, 320, 240);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  // The line to the server is dead, though the browser says it is online.
  const reconnect = await cutTheLine(context);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Photos & videos" }).click();
  await (
    await chooser
  ).setFiles({
    name: "offline.png",
    mimeType: "image/png",
    buffer: Buffer.from(picture, "base64"),
  });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(waiting(page)).toBeVisible({ timeout: 30_000 });
  expect(await serverMessages(page, roomId)).toEqual([]);

  await reconnect();
  await expect
    .poll(
      async () =>
        (await serverMessages(page, roomId)).filter((message) =>
          message.attachments.some((file) => file.kind === "image"),
        ).length,
      { timeout: 45_000 },
    )
    .toBe(1);
  await expect(waiting(page)).toHaveCount(0);
});

test("a photo and a document sent appear from the bytes already in the page, not downloaded again", async ({
  page,
  context,
  academy,
}) => {
  const files = await keepChatFiles(context);
  const { roomId } = await openGroupChat(page, academy);

  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const draw = canvas.getContext("2d")!;
    draw.fillStyle = "#3060c0";
    draw.fillRect(0, 0, 320, 240);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const photoChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Photos & videos" }).click();
  await (
    await photoChooser
  ).setFiles({
    name: "buffered-photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(picture, "base64"),
  });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Open photo buffered-photo.png" }),
  ).toBeVisible({ timeout: 30_000 });

  const documentChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Document" }).click();
  await (
    await documentChooser
  ).setFiles({
    name: "buffered-notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Buffered bytes from this page.\n"),
  });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Open buffered-notes.txt" }),
  ).toBeVisible({ timeout: 30_000 });

  await expect
    .poll(async () => (await serverMessages(page, roomId)).length, {
      timeout: 45_000,
    })
    .toBe(2);
  const attachments = (await serverMessages(page, roomId)).flatMap(
    (message) => message.attachments,
  );
  const photo = attachments.find((file) => file.kind === "image");
  const sentDocument = attachments.find((file) => file.kind === "file");
  expect(photo).toBeTruthy();
  expect(sentDocument).toBeTruthy();

  // Opening the sent document reads it from its bytes too.
  await page.getByRole("button", { name: "Open buffered-notes.txt" }).click();
  await expect(page.getByText("Buffered bytes from this page.")).toBeVisible({
    timeout: 30_000,
  });

  expect(files.readUrls.filter((url) => url.includes(photo!.id))).toEqual([]);
  expect(
    files.readUrls.filter((url) => url.includes(sentDocument!.id)),
  ).toEqual([]);
});
