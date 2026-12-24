import type { Page } from "@playwright/test";

import {
  API,
  decodedSeconds,
  FAKE_MICROPHONE,
  keepChatFiles,
  microphonesOn,
  noteMicrophones,
  serverVoiceMessages,
} from "./support/chatFiles";
import { Academy, expect, test } from "./support/test";

test.use(FAKE_MICROPHONE);

async function openGroupChat(
  page: Page,
  academy: Academy,
  title = "Voice Course",
) {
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
  return roomId;
}

/** Records for about `seconds` and sends it. */
async function recordAndSend(page: Page, seconds: number) {
  await page.getByRole("button", { name: "Record voice message" }).click();
  const send = page.getByRole("button", { name: "Send voice message" });
  await expect(send).toBeVisible();
  await page.waitForTimeout(seconds * 1000);
  await send.click();
}

test("a double tap on the microphone records one voice message that plays, and lets the microphone go", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  // A phone that takes a moment to hand over the microphone.
  await noteMicrophones(context, { handOverMs: 600 });
  const roomId = await openGroupChat(page, academy);

  // Two taps before the browser has handed over the microphone.
  const microphone = page.getByRole("button", { name: "Record voice message" });
  await microphone.click();
  await microphone.click();
  const send = page.getByRole("button", { name: "Send voice message" });
  await expect(send).toBeVisible();
  await page.waitForTimeout(2_500);
  await send.click();

  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  const [voice] = await serverVoiceMessages(page, roomId);
  const seconds = await decodedSeconds(page, voice!.attachments[0]!.id);
  expect(seconds).toBeGreaterThan(1.5);
  expect(seconds).toBeLessThan(5);
  expect(await microphonesOn(page), "the microphone is still on").toBe(0);

  // The next voice message is only the new recording.
  await recordAndSend(page, 1.5);
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(2);
  const second = (await serverVoiceMessages(page, roomId))[1]!;
  const secondSeconds = await decodedSeconds(page, second.attachments[0]!.id);
  expect(secondSeconds).toBeGreaterThan(1);
  expect(secondSeconds).toBeLessThan(3.5);
  expect(await microphonesOn(page)).toBe(0);

  // And it plays in the chat.
  await page.reload();
  const play = page.getByRole("button", { name: "Play voice message" });
  await expect(play).toHaveCount(2);
  await play.first().click();
  await expect(
    page.getByRole("button", { name: "Pause voice message" }),
  ).toHaveCount(1);
});

/**
 * A voice message whose file no browser can open, sent as the app sends
 * any file: like those forwarded on 2 Dec 2026, two recordings shuffled
 * together (here: a WebM header and nothing a decoder can use).
 */
async function sendBrokenVoiceMessage(page: Page, roomId: string) {
  await page.evaluate(
    async ({ api, roomId }) => {
      const bytes = new Uint8Array(4_000);
      bytes.set([0x1a, 0x1a, 0x45, 0xdf, 0xa3]);
      for (let i = 5; i < bytes.length; i += 1) bytes[i] = (i * 37) % 251;
      const call = async (path: string, body: unknown) => {
        const answer = await fetch(`${api}${path}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!answer.ok) throw new Error(await answer.text());
        return ((await answer.json()) as { data: Record<string, string> }).data;
      };
      const started = await call(`/chat/rooms/${roomId}/uploads`, {
        kind: "audio",
        name: "Voice message broken.weba",
        mimeType: "audio/webm",
        size: bytes.length,
        durationMs: 2_000,
      });
      await fetch(started.uploadUrl!, {
        method: "PUT",
        headers: { "Content-Type": "audio/webm" },
        body: bytes,
      });
      await call(`/chat/uploads/${started.uploadId}/complete`, {});
      await call(`/chat/rooms/${roomId}/messages`, {
        clientId: crypto.randomUUID(),
        body: "",
        attachmentIds: [started.uploadId],
      });
    },
    { api: API, roomId },
  );
}

test("when a voice message ends, the next one plays by itself, past one that can't be played", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const roomId = await openGroupChat(page, academy);
  await recordAndSend(page, 1.5);
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await sendBrokenVoiceMessage(page, roomId);
  await recordAndSend(page, 1.5);
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(3);

  await page.reload();
  const voiceButtons = page.getByRole("button", {
    name: /^(Play voice message|Pause voice message|Voice message can.t be played)$/u,
  });
  await expect(voiceButtons).toHaveCount(3);
  await voiceButtons.first().click();
  await expect(voiceButtons.first()).toHaveAccessibleName(
    "Pause voice message",
  );
  // The first ends; the broken one says so and is passed over; the third
  // starts without a tap.
  await expect(voiceButtons.nth(2)).toHaveAccessibleName(
    "Pause voice message",
    { timeout: 15_000 },
  );
  await expect(voiceButtons.nth(1)).toHaveAccessibleName(
    "Voice message can't be played",
  );
  await expect(page.getByText("Can’t be played")).toBeVisible();
  await expect(voiceButtons.first()).toHaveAccessibleName("Play voice message");
});

test("a voice message plays from the device while it is still on its way", async ({
  page,
  context,
  academy,
}) => {
  // Its upload never finishes: the message stays on its way.
  const store = await keepChatFiles(context);
  store.holdUploads = true;
  await openGroupChat(page, academy);
  await recordAndSend(page, 1.5);

  // It said “Can’t be played” until it was sent (procodrr.com, 3 Dec 2026).
  const play = page.getByRole("button", { name: "Play voice message" });
  await expect(play).toHaveCount(1);
  await play.click();
  await expect(
    page.getByRole("button", { name: "Pause voice message" }),
  ).toHaveCount(1);
  await expect(page.getByText("Can’t be played")).toHaveCount(0);
});

test("Back leaves a chat whose recording has stopped, and keeps it as the draft", async ({
  page,
  academy,
}) => {
  // A title of its own: the list holds the chats of the tests before.
  const roomId = await openGroupChat(page, academy, "Draft Course");
  // Into the chat from the list, so Back has the list to go to.
  await page.goto("/chat");
  const row = page
    .getByRole("list", { name: "Chats" })
    .getByText("Draft Course");
  await row.first().click();
  await expect(page).toHaveURL(new RegExp(roomId, "u"));
  await page.getByRole("button", { name: "Record voice message" }).click();
  const send = page.getByRole("button", { name: "Send voice message" });
  await expect(send).toBeVisible();
  await page.waitForTimeout(1_500);

  // Leaving for another page stops it and keeps it.
  await page
    .getByRole("link", { name: "Courses", exact: true })
    .first()
    .click();
  await expect(send).toHaveCount(0);
  await page.goBack();
  await expect(send).toBeVisible();

  await page.goBack();
  await expect(page).not.toHaveURL(new RegExp(roomId, "u"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row.first().click();
  await expect(send).toBeVisible();
});
