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

async function openGroupChat(page: Page, academy: Academy) {
  const course = await academy.createCourse({
    title: "Voice Course",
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

test("when a voice message ends, the next one plays by itself", async ({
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
  await recordAndSend(page, 1.5);
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(2);

  await page.reload();
  const voiceButtons = page.getByRole("button", {
    name: /^(Play|Pause) voice message$/u,
  });
  await expect(voiceButtons).toHaveCount(2);
  await voiceButtons.first().click();
  await expect(voiceButtons.first()).toHaveAccessibleName(
    "Pause voice message",
  );
  // The first ends; the second starts without a tap.
  await expect(voiceButtons.nth(1)).toHaveAccessibleName(
    "Pause voice message",
    { timeout: 10_000 },
  );
  await expect(voiceButtons.first()).toHaveAccessibleName("Play voice message");
});
