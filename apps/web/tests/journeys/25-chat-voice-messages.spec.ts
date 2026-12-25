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

test("a recording left running in the background stops at the limit and can still be sent", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await page.clock.install();
  const roomId = await openGroupChat(page, academy);
  await page.getByRole("button", { name: "Record voice message" }).click();
  const send = page.getByRole("button", { name: "Send voice message" });
  await expect(send).toBeVisible();
  await page.waitForTimeout(1_500);

  // As in a hidden tab: no frames are drawn any more, and an hour goes by.
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });
  await page.waitForTimeout(200);
  await page.clock.fastForward("01:05:00");
  await expect(
    page.getByText(/Recording stopped at the 15 minute/u),
  ).toBeVisible();

  await send.click();
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
});

test("a recording left behind waits in its chat, can be heard, sent or deleted", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await noteMicrophones(context);
  const roomId = await openGroupChat(page, academy);
  const record = async () => {
    await page.getByRole("button", { name: "Record voice message" }).click();
    await expect(
      page.getByRole("button", { name: "Send voice message" }),
    ).toBeVisible();
    await page.waitForTimeout(2_000);
  };
  const waiting = page.getByRole("group", {
    name: "Voice message not sent yet",
  });
  const inList = page.getByText(/^Draft:\s*Voice message, 0:0\d$/u);

  await record();
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect.poll(() => microphonesOn(page)).toBe(0);
  await page.getByRole("link", { name: "Chats", exact: true }).click();
  await expect(inList).toBeVisible();

  // Still there after a reload, and nothing was sent.
  await page.goto(`/chat/${roomId}`);
  await expect(waiting).toBeVisible();
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(0);
  await waiting.getByRole("button", { name: "Play recording" }).click();
  await expect(
    waiting.getByRole("button", { name: "Pause recording" }),
  ).toBeVisible();

  // The same chat in a second tab shows it too.
  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  const waitingThere = other.getByRole("group", {
    name: "Voice message not sent yet",
  });
  await expect(waitingThere).toBeVisible();

  await waiting.getByRole("button", { name: "Send voice message" }).click();
  await expect(waiting).toBeHidden();
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  const [voice] = await serverVoiceMessages(page, roomId);
  expect(await decodedSeconds(page, voice!.attachments[0]!.id)).toBeGreaterThan(
    1,
  );

  // Sent once: the other tab does not send it again.
  await waitingThere
    .getByRole("button", { name: "Send voice message" })
    .click();
  await expect(
    other.getByText("That recording was already sent or deleted."),
  ).toBeVisible();
  await expect(waitingThere).toBeHidden();
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(1);
  await other.close();

  // Deleted: gone for good, and never sent.
  await record();
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("link", { name: "Chats", exact: true }).click();
  await expect(inList).toBeVisible();
  await page.goto(`/chat/${roomId}`);
  await waiting.getByRole("button", { name: "Delete recording" }).click();
  await expect(
    page.getByRole("textbox", { name: "Type a message" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Type a message" }),
  ).toBeVisible();
  await expect(waiting).toBeHidden();
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(1);
});

const waitingIn = (page: Page) =>
  page.getByRole("group", { name: "Voice message not sent yet" });

/** Records, and leaves the chat for Home while it records. */
async function leaveWhileRecording(page: Page, seconds: number) {
  await page.getByRole("button", { name: "Record voice message" }).click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toBeVisible();
  await page.waitForTimeout(seconds * 1000);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toHaveCount(0);
}

test("a recording that met the limit as the chat was left waits in its chat", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await page.clock.install();
  // The browser hands a stopped recording over a moment after the stop.
  await context.addInitScript(() => {
    const Recorder = window.MediaRecorder;
    window.MediaRecorder = class extends Recorder {
      override set onstop(handler: ((event: Event) => void) | null) {
        super.onstop = (event) => {
          (window as unknown as { handOver: () => void }).handOver = () =>
            handler?.(event);
        };
      }
    };
  });
  const roomId = await openGroupChat(page, academy);
  await page.getByRole("button", { name: "Record voice message" }).click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toBeVisible();
  await page.waitForTimeout(1_500);
  await page.clock.fastForward("01:05:00");
  await page.waitForFunction(() => "handOver" in window);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toHaveCount(0);
  await page.evaluate(() =>
    (window as unknown as { handOver: () => void }).handOver(),
  );

  await page.getByRole("link", { name: "Chats", exact: true }).click();
  await expect(page.getByText(/^Draft:\s*Voice message/u)).toBeVisible();
  await page.goto(`/chat/${roomId}`);
  await expect(waitingIn(page)).toBeVisible();
});

test("playing a waiting recording takes over from a sent voice message", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await page.setViewportSize({ width: 1280, height: 560 });
  const roomId = await openGroupChat(page, academy);
  await recordAndSend(page, 3);
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  for (let index = 0; index < 8; index += 1) {
    const sent = await page.request.post(
      `${API}/chat/rooms/${roomId}/messages`,
      {
        data: {
          clientId: crypto.randomUUID(),
          body: `Line ${index}\n.\n.\n.\n.`,
        },
      },
    );
    expect(sent.ok(), await sent.text()).toBe(true);
  }
  await leaveWhileRecording(page, 2);
  await page.goto(`/chat/${roomId}`);
  await expect(waitingIn(page)).toBeVisible();

  const log = page.getByRole("log", { name: "Messages" });
  const sentVoice = log.getByRole("button", { name: "Play voice message" });
  await sentVoice.scrollIntoViewIfNeeded();
  await sentVoice.click();
  await log.getByRole("button", { name: "Pause voice message" }).click();
  await log.hover();
  await page.mouse.wheel(0, 5_000);
  const bar = page.getByRole("region", { name: "Voice message playing" });
  await expect(bar).toBeVisible();

  // Else the bar could play the sent one over the waiting one.
  await waitingIn(page).getByRole("button", { name: "Play recording" }).click();
  await expect(bar).toHaveCount(0);
  await expect(
    waitingIn(page).getByRole("button", { name: "Pause recording" }),
  ).toBeVisible();
});

test("a waiting recording this device cannot queue stays until it is delivered, and goes once", async ({
  page,
  context,
  academy,
}) => {
  const store = await keepChatFiles(context);
  // The queue of messages on their way cannot be written.
  await context.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      if (name === "veolms-chat-outbox") throw new Error("No space");
      return open.call(this, name, version);
    };
  });
  const roomId = await openGroupChat(page, academy);
  await leaveWhileRecording(page, 2);
  await page.goto(`/chat/${roomId}`);
  store.holdUploads = true;
  const uploading = page.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      request.url().startsWith("http://127.0.0.1:9/"),
  );
  await waitingIn(page)
    .getByRole("button", { name: "Send voice message" })
    .click();
  await uploading;
  await expect(waitingIn(page)).toBeHidden();
  await page.close();

  // Not delivered: it waits in its chat again.
  store.holdUploads = false;
  const again = await context.newPage();
  await again.goto(`/chat/${roomId}`);
  await expect(waitingIn(again)).toBeVisible();
  expect(await serverVoiceMessages(again, roomId)).toHaveLength(0);

  // A second tab that shows it too, and sends it at the same time.
  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  await expect(waitingIn(other)).toBeVisible();
  await Promise.all(
    [again, other].map((tab) =>
      waitingIn(tab)
        .getByRole("button", { name: "Send voice message" })
        .click(),
    ),
  );
  await expect
    .poll(async () => (await serverVoiceMessages(again, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await again.waitForTimeout(3_000);
  expect(await serverVoiceMessages(again, roomId)).toHaveLength(1);

  // Delivered: it waits no more.
  await again.reload();
  await expect(
    again.getByRole("textbox", { name: "Type a message" }),
  ).toBeVisible();
  await expect(waitingIn(again)).toHaveCount(0);
});

/**
 * A voice message whose file no browser can open, sent as the app sends
 * any file: a WebM start, which is all the server checks, and nothing after
 * it that a decoder can use.
 */
async function sendBrokenVoiceMessage(page: Page, roomId: string) {
  await page.evaluate(
    async ({ api, roomId }) => {
      const bytes = new Uint8Array(4_000);
      bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
      for (let i = 4; i < bytes.length; i += 1) bytes[i] = (i * 37) % 251;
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
