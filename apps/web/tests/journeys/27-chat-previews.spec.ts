import type { Page } from "@playwright/test";

import {
  API,
  keepChatFiles,
  serverMessages,
  type SentAttachment,
} from "./support/chatFiles";
import { Academy, expect, test } from "./support/test";

let chats = 0;

async function openGroupChat(page: Page, academy: Academy) {
  chats += 1;
  const title = `Preview Course ${chats}`;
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
  return { roomId };
}

/** A solid 320×240 PNG, small enough to make a bubble picture from. */
async function sendPhoto(page: Page, name: string) {
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const draw = canvas.getContext("2d")!;
    draw.fillStyle = "#206040";
    draw.fillRect(0, 0, 320, 240);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Photos & videos" }).click();
  await (
    await chooser
  ).setFiles({
    name,
    mimeType: "image/png",
    buffer: Buffer.from(picture, "base64"),
  });
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

async function sentPhoto(page: Page, roomId: string): Promise<SentAttachment> {
  await expect
    .poll(async () => (await serverMessages(page, roomId)).length, {
      timeout: 45_000,
    })
    .toBe(1);
  const attachments = (await serverMessages(page, roomId)).flatMap(
    (message) => message.attachments,
  );
  const photo = attachments.find((file) => file.kind === "image");
  expect(photo).toBeTruthy();
  return photo!;
}

test("a sent photo comes back as its small preview, not the whole file", async ({
  page,
  context,
  academy,
}) => {
  const files = await keepChatFiles(context);
  const { roomId } = await openGroupChat(page, academy);
  await sendPhoto(page, "preview-photo.png");

  const photo = await sentPhoto(page, roomId);
  expect(photo.previewUrl).toBeTruthy();
  // The file went up, and the bubble picture with it.
  expect(files.uploads).toBeGreaterThanOrEqual(2);

  // The page is opened again: the bytes kept in memory are gone.
  const readsBeforeReload = files.previewReads.length;
  await page.reload();
  const bubble = page.getByRole("button", {
    name: "Open photo preview-photo.png",
  });
  await expect(bubble).toBeVisible({ timeout: 30_000 });

  // The bubble asks for the small picture and shows it, not the whole file.
  await expect
    .poll(() => files.previewReads.length, { timeout: 30_000 })
    .toBeGreaterThan(readsBeforeReload);
  await expect(bubble.locator("img")).toHaveAttribute(
    "src",
    `${API}/chat/uploads/${photo.id}/preview`,
  );
  expect(
    files.readUrls.filter(
      (url) => url.includes(photo.id) && !url.includes("-preview"),
    ),
  ).toEqual([]);
});

test("a photo whose preview could not be saved shows its icon, not the whole file", async ({
  page,
  context,
  academy,
}) => {
  const files = await keepChatFiles(context);
  files.failPreviewUploads = true;
  const { roomId } = await openGroupChat(page, academy);
  await sendPhoto(page, "no-preview-photo.png");

  const photo = await sentPhoto(page, roomId);
  // A failed preview still names its URL; the chat shows the kind's icon.
  expect(photo.previewUrl).toBeTruthy();

  const readsBeforeReload = files.previewReads.length;
  await page.reload();
  const bubble = page.getByRole("button", {
    name: "Open photo no-preview-photo.png",
  });
  await expect(bubble).toBeVisible({ timeout: 30_000 });

  // The bubble asked for the preview, failed, and showed the icon.
  await page.waitForTimeout(2_000);
  expect(files.previewReads.length).toBeGreaterThan(readsBeforeReload);
  await expect(bubble.locator("img")).toHaveCount(0);
  // Nothing read the whole file to fill the bubble.
  expect(files.readUrls.filter((url) => url.includes(photo.id))).toEqual([]);
});
