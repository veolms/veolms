import type { BrowserContext, Page } from "@playwright/test";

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

/**
 * The recording left behind is on the device. The browser hands it over after
 * the chat has gone, later on a busy machine, and a page closed before that
 * has nothing to keep.
 */
async function recordingKept(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("veolms-chat-cache");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        if (!db.objectStoreNames.contains("entries")) return 0;
        const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
          const request = db
            .transaction("entries")
            .objectStore("entries")
            .getAllKeys();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        db.close();
        return keys.filter((key) => String(key).includes(":draft-voice:"))
          .length;
      }),
    )
    .toBeGreaterThan(0);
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
  await recordingKept(page);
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
  await recordingKept(page);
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
 * What a tab reads of the kept recordings is as old as the reading, and
 * reaches the page only at `giveReads`: two tabs, or a slow browser store,
 * with the timing fixed.
 */
async function holdKeptReads(context: BrowserContext) {
  await context.addInitScript(() => {
    const waiting: (() => void)[] = [];
    let held = true;
    Object.assign(window, {
      holdReads: () => (held = true),
      giveReads: () => {
        held = false;
        waiting.splice(0).forEach((give) => give());
      },
    });
    const hold = (request: IDBRequest) =>
      Object.defineProperty(request, "onsuccess", {
        set: (handler: () => void) =>
          request.addEventListener("success", () =>
            held ? waiting.push(handler) : handler(),
          ),
      });
    const { get, getAll } = IDBObjectStore.prototype;
    const isKept = (query: unknown) =>
      String((query as IDBKeyRange)?.lower ?? query).includes("draft-voice");
    IDBObjectStore.prototype.get = function (query) {
      const request = get.call(this, query);
      return this.transaction.mode === "readonly" && isKept(query)
        ? hold(request)
        : request;
    };
    IDBObjectStore.prototype.getAll = function (query, count) {
      const request = getAll.call(this, query as IDBKeyRange, count);
      return isKept(query) ? hold(request) : request;
    };
  });
}
const giveReads = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { giveReads: () => void }).giveReads(),
  );

/** A second course's group chat, as the admin signed in already. */
async function anotherGroupChat(page: Page, academy: Academy) {
  const course = await academy.createCourse({
    title: "Second Voice Course",
    pricing: "free",
  });
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const body = await created.text();
  expect(created.ok(), body).toBe(true);
  return (JSON.parse(body) as { data: { room: { id: string } } }).data.room.id;
}

test("recordings left in two chats from two tabs at once both wait", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await holdKeptReads(context);
  const first = await openGroupChat(page, academy);
  const second = await anotherGroupChat(page, academy);
  const other = await context.newPage();
  await other.goto(`/chat/${second}`);
  await leaveWhileRecording(page, 1.5);
  await leaveWhileRecording(other, 1.5);
  await page.waitForTimeout(500);
  await giveReads(page);
  await giveReads(other);
  await page.waitForTimeout(1_000);
  await other.close();

  for (const roomId of [first, second]) {
    await page.goto(`/chat/${roomId}`);
    await giveReads(page);
    await expect(waitingIn(page)).toBeVisible();
  }
});

test("a waiting recording sent from two tabs at once goes once, and the other tab says so", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const roomId = await openGroupChat(page, academy);
  await leaveWhileRecording(page, 1.5);
  await recordingKept(page);
  await page.close();
  await holdKeptReads(context);
  const tabs = [await context.newPage(), await context.newPage()];
  for (const tab of tabs) {
    await tab.goto(`/chat/${roomId}`);
    await giveReads(tab);
    await expect(waitingIn(tab)).toBeVisible();
    await tab.evaluate(() =>
      (window as unknown as { holdReads: () => void }).holdReads(),
    );
  }
  await Promise.all(
    tabs.map((tab) =>
      waitingIn(tab)
        .getByRole("button", { name: "Send voice message" })
        .click(),
    ),
  );
  await tabs[0]!.waitForTimeout(500);
  for (const tab of tabs) await giveReads(tab);
  const refusals = async () =>
    (
      await Promise.all(
        tabs.map((tab) =>
          tab.getByText("That recording was already sent or deleted.").count(),
        ),
      )
    ).filter(Boolean).length;
  await expect.poll(refusals).toBe(1);
  await expect
    .poll(async () => (await serverVoiceMessages(tabs[0]!, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await tabs[0]!.waitForTimeout(3_000);
  expect(await serverVoiceMessages(tabs[0]!, roomId)).toHaveLength(1);
});

test("a waiting recording another tab is sending stays here, and goes once if that tab closes", async ({
  page,
  context,
  academy,
}) => {
  const store = await keepChatFiles(context);
  // The queue of messages on their way cannot be written, so the recording is
  // the sending tab's until it is delivered.
  await context.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      if (name === "veolms-chat-outbox") throw new Error("No space");
      return open.call(this, name, version);
    };
  });
  const roomId = await openGroupChat(page, academy);
  await leaveWhileRecording(page, 1.5);
  await recordingKept(page);
  await page.goto(`/chat/${roomId}`);
  await expect(waitingIn(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  await expect(waitingIn(other)).toBeVisible();

  store.holdUploads = true;
  const uploading = other.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      request.url().startsWith("http://127.0.0.1:9/"),
  );
  const send = { name: "Send voice message" };
  await waitingIn(other).getByRole("button", send).click();
  await uploading;
  await waitingIn(page).getByRole("button", send).click();
  await expect(
    page.getByText("That recording was already sent or deleted."),
  ).toBeVisible();
  await expect(waitingIn(page)).toBeVisible();

  // The other tab goes before it is delivered: this one sends it.
  await other.close();
  store.holdUploads = false;
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(0);
  await waitingIn(page).getByRole("button", send).click();
  await expect(waitingIn(page)).toBeHidden();
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await page.waitForTimeout(3_000);
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(1);
});

test("a waiting recording whose Send is pressed twice is sent", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await holdKeptReads(context);
  const roomId = await openGroupChat(page, academy);
  await giveReads(page);
  await leaveWhileRecording(page, 1.5);
  await recordingKept(page);
  await page.goto(`/chat/${roomId}`);
  await giveReads(page);
  await expect(waitingIn(page)).toBeVisible();
  // The second press comes while the first still looks the recording up.
  await page.evaluate(() =>
    (window as unknown as { holdReads: () => void }).holdReads(),
  );
  await waitingIn(page)
    .getByRole("button", { name: "Send voice message" })
    .dblclick();
  await page.waitForTimeout(500);
  await giveReads(page);
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await expect(waitingIn(page)).toHaveCount(0);
});

/** The browser refuses the locks that keep a recording to one tab. */
async function refuseRecordingLocks(context: BrowserContext) {
  await context.addInitScript(() => {
    const request = LockManager.prototype.request as (
      ...args: unknown[]
    ) => Promise<unknown>;
    LockManager.prototype.request = function (
      this: LockManager,
      ...args: unknown[]
    ) {
      return String(args[0]).startsWith("veolms-chat-draft-voice:")
        ? Promise.reject(new DOMException("Refused", "SecurityError"))
        : request.apply(this, args);
    } as typeof LockManager.prototype.request;
  });
}

test("a waiting recording is sent though the browser refuses its lock", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await refuseRecordingLocks(context);
  const roomId = await openGroupChat(page, academy);
  await leaveWhileRecording(page, 1.5);
  await recordingKept(page);
  await page.goto(`/chat/${roomId}`);
  await waitingIn(page)
    .getByRole("button", { name: "Send voice message" })
    .click();
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await expect(waitingIn(page)).toHaveCount(0);
});

test("sending a recording does not delete a newer one another tab left in the chat", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const roomId = await openGroupChat(page, academy);
  // Open before the first recording waits: it does not know of it.
  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  await expect(
    other.getByRole("button", { name: "Record voice message" }),
  ).toBeVisible();
  await leaveWhileRecording(page, 1.5);
  await recordingKept(page);
  await page.goto(`/chat/${roomId}`);
  await expect(waitingIn(page)).toBeVisible();
  await leaveWhileRecording(other, 1.5);
  await other.waitForTimeout(500);

  await waitingIn(page)
    .getByRole("button", { name: "Send voice message" })
    .click();
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await page.reload();
  await expect(waitingIn(page)).toBeVisible();
  await waitingIn(page)
    .getByRole("button", { name: "Send voice message" })
    .click();
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length, {
      timeout: 30_000,
    })
    .toBe(2);
});

test("a recording deleted while the kept ones are still being read stays deleted", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const roomId = await openGroupChat(page, academy);
  await leaveWhileRecording(page, 1.5);
  await recordingKept(page);
  await holdKeptReads(context);
  await page.goto(`/chat/${roomId}`);
  // The kept one is not here yet: a newer one takes its place, and goes.
  await leaveWhileRecording(page, 1.5);
  await page.getByRole("link", { name: "Chats", exact: true }).click();
  await page.getByText(/^Draft:\s*Voice message/u).click();
  await waitingIn(page)
    .getByRole("button", { name: "Delete recording" })
    .click();
  await expect(waitingIn(page)).toHaveCount(0);
  await giveReads(page);
  await page.waitForTimeout(1_000);
  await expect(waitingIn(page)).toHaveCount(0);
  await page.reload();
  await giveReads(page);
  await page.waitForTimeout(1_000);
  await expect(waitingIn(page)).toHaveCount(0);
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

test("a press on the microphone is answered at once, and a recording cancelled before it opens lets it go", async ({
  page,
  context,
  academy,
}) => {
  await noteMicrophones(context, { handOverMs: 3_000 });
  await openGroupChat(page, academy);
  await page.getByRole("button", { name: "Record voice message" }).click();
  await expect(page.getByText("Starting the microphone…")).toBeVisible();
  // Nothing says "speak" yet.
  const send = page.getByRole("button", { name: "Send voice message" });
  await expect(send).toHaveCount(0);

  await page.getByRole("button", { name: "Cancel recording" }).click();
  await expect(
    page.getByRole("textbox", { name: "Type a message" }),
  ).toBeVisible();
  // The browser hands the microphone over now: it is given straight back.
  await page.waitForFunction(
    () =>
      (window as unknown as { __microphones: MediaStream[] }).__microphones
        .length === 1,
  );
  await expect.poll(() => microphonesOn(page)).toBe(0);
  await expect(send).toHaveCount(0);
});

test("a recording starts though the phone's audio system never answers", async ({
  page,
  context,
  academy,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(AudioContext.prototype, "state", {
      get: () => "suspended",
    });
    AudioContext.prototype.resume = () => new Promise(() => {});
  });
  await openGroupChat(page, academy);
  await page.getByRole("button", { name: "Record voice message" }).click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toBeVisible();
});

test("a recording in a very quiet room does not wait for a louder sound", async ({
  page,
  context,
  academy,
}) => {
  await context.addInitScript(() => {
    AnalyserNode.prototype.getFloatTimeDomainData = (data) =>
      void data.fill(0.00003);
  });
  await page.clock.install();
  await openGroupChat(page, academy);
  // No time goes by, so a wait of any length would never end.
  await page.clock.pauseAt(Date.now() + 3_600_000);
  await page.getByRole("button", { name: "Record voice message" }).click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toBeVisible();
});

test("Undo of a voice message for later never costs a newer recording", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  await refuseRecordingLocks(context);
  const roomId = await openGroupChat(page, academy);
  const box = page.getByRole("textbox", { name: "Type a message" });
  const time = page.getByRole("dialog", { name: "When should it go out?" });
  const record = page.getByRole("button", { name: "Record voice message" });
  const undo = page.getByRole("button", { name: "Undo" });
  const scheduled = async () => {
    const answer = await page.request.get(`${API}/chat/scheduled`);
    const { data } = (await answer.json()) as {
      data: { messages: { id: string; roomId: string }[] };
    };
    return data.messages.filter((one) => one.roomId === roomId);
  };

  await box.fill("/schedule");
  await box.press("Enter");
  await expect(time).toBeVisible();
  await record.click();
  await expect(
    page.getByRole("button", { name: "Schedule voice message" }),
  ).toBeVisible();
  await page.waitForTimeout(1_200);
  await page.getByRole("button", { name: "Schedule voice message" }).click();
  await expect.poll(scheduled).toHaveLength(1);

  // While another one is recorded, Undo leaves both as they are.
  await record.click();
  await expect(
    page.getByRole("button", { name: "Send voice message" }),
  ).toBeVisible();
  await page.waitForTimeout(1_200);
  await undo.click();
  await expect(
    page.getByText("Send or delete the new recording first"),
  ).toBeVisible();
  expect(await scheduled()).toHaveLength(1);
  await page.getByRole("button", { name: "Send voice message" }).click();
  await expect
    .poll(async () => (await serverVoiceMessages(page, roomId)).length)
    .toBe(1);

  // Scheduled once more. While the server is slow to take it back, its
  // recording is in the box already, so no newer one can take its place.
  await box.fill("/schedule");
  await box.press("Enter");
  await expect(time).toBeVisible();
  await record.click();
  await page.waitForTimeout(1_500);
  await page.getByRole("button", { name: "Schedule voice message" }).click();
  await expect.poll(scheduled).toHaveLength(2);
  let answer = () => {};
  const slow = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`${API}/chat/scheduled/*`, async (route) => {
    if (route.request().method() === "DELETE") await slow;
    await route.fallback();
  });
  await undo.click();
  await expect(waitingIn(page)).toBeVisible();
  await expect(record).toHaveCount(0);
  // Nor is it sent from another tab while its message may still go out.
  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  await other.getByRole("button", { name: "Send voice message" }).click();
  await other.waitForTimeout(1_000);
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(1);
  await expect(waitingIn(other)).toBeVisible();
  // Nor from here.
  await page.getByRole("button", { name: "Send voice message" }).click();
  await page.waitForTimeout(1_000);
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(1);
  answer();
  await expect(time).toBeVisible();
  await expect(waitingIn(page)).toBeVisible();
  const left = await scheduled();
  expect(left).toHaveLength(1);
  expect(await serverVoiceMessages(page, roomId)).toHaveLength(1);
  // Undo is done: the other tab sends it.
  await other.getByRole("button", { name: "Send voice message" }).click();
  await expect.poll(() => serverVoiceMessages(page, roomId)).toHaveLength(2);
  await other.close();
  // The team member is shared with other tests: nothing is left waiting.
  await page.request.delete(`${API}/chat/scheduled/${left[0]!.id}`);
});

/**
 * A voice message for later whose Undo waits for the server, in `page`, and
 * the chat in another tab, which shows the recording that comes back.
 */
async function undoStillRunning(
  page: Page,
  context: BrowserContext,
  academy: Academy,
) {
  await keepChatFiles(context);
  const roomId = await openGroupChat(page, academy);
  const box = page.getByRole("textbox", { name: "Type a message" });
  await box.fill("/schedule");
  await box.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "When should it go out?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Record voice message" }).click();
  await page.waitForTimeout(1_500);
  await page.getByRole("button", { name: "Schedule voice message" }).click();
  // On the server: only then has Undo an answer to wait for.
  await expect
    .poll(async () => (await page.request.get(`${API}/chat/scheduled`)).text())
    .toContain(roomId);

  let refuse = () => {};
  const slow = new Promise<void>((resolve) => (refuse = resolve));
  await page.route(`${API}/chat/scheduled/*`, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    await slow;
    await route.fulfill({ status: 500, body: "{}" }).catch(() => {});
  });
  await page.getByRole("button", { name: "Undo" }).click();
  await recordingKept(page);
  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  await expect(waitingIn(other)).toBeVisible();
  return {
    roomId,
    other,
    /** The server's answer comes: the message was not taken back. */
    refuse,
    /** The other tab tries to send the recording, and may not. */
    async notSentThere() {
      await other.getByRole("button", { name: "Send voice message" }).click();
      const said = other.getByText(
        "That recording was already sent or deleted.",
      );
      await expect(said).toBeVisible();
      expect(await serverVoiceMessages(other, roomId)).toHaveLength(0);
    },
    /** The team member is shared with other tests: nothing is left waiting. */
    async cleanUp() {
      const list = await other.request.get(`${API}/chat/scheduled`);
      const { data } = (await list.json()) as {
        data: { messages: { id: string }[] };
      };
      for (const { id } of data.messages)
        await other.request.delete(`${API}/chat/scheduled/${id}`);
    },
  };
}

test("a recording Undo could not bring back is never sent from another tab, though a newer one took its place", async ({
  page,
  context,
  academy,
}) => {
  const { roomId, other, refuse, notSentThere, cleanUp } =
    await undoStillRunning(page, context, academy);
  await waitingIn(page)
    .getByRole("button", { name: "Delete recording" })
    .click();
  await expect(waitingIn(page)).toHaveCount(0);
  // Saving is slow from here on: what comes after the newer one waits for it.
  await page.evaluate(() => {
    const complete = Object.getOwnPropertyDescriptor(
      IDBTransaction.prototype,
      "oncomplete",
    )!;
    const saved = new Promise<void>((resolve) =>
      Object.assign(window, { finishSaving: resolve }),
    );
    Object.defineProperty(IDBTransaction.prototype, "oncomplete", {
      ...complete,
      set(done: () => void) {
        complete.set!.call(this, () => void saved.then(done));
      },
    });
  });
  await leaveWhileRecording(page, 1.5);
  await recordingKept(page);
  // The browser froze the tab with Undo: its time passed.
  await other.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("veolms-chat-cache");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction("entries", "readwrite");
      const entries = tx.objectStore("entries");
      const keys = entries.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result)
          if (String(key).includes(":held-voice:")) entries.put(1, key);
      };
      tx.oncomplete = () => resolve();
    });
    db.close();
  });
  await notSentThere();
  await expect(waitingIn(other)).toBeVisible();

  const refused = page.waitForResponse(
    (response) => response.request().method() === "DELETE",
  );
  refuse();
  await refused;
  // Not in the moment before "never" is saved, either.
  await page.waitForTimeout(500);
  await notSentThere();
  await expect(waitingIn(other)).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { finishSaving: () => void }).finishSaving(),
  );
  await page.waitForTimeout(1_000);
  await notSentThere();
  await expect(waitingIn(other)).toHaveCount(0);
  // Nor a moment later: one that was sent takes a while to arrive.
  await other.waitForTimeout(4_000);
  expect(await serverVoiceMessages(other, roomId)).toHaveLength(0);
  await cleanUp();
});

test("a recording is not sent from another tab when the one with Undo is closed before its answer", async ({
  page,
  context,
  academy,
}) => {
  const { notSentThere, cleanUp } = await undoStillRunning(
    page,
    context,
    academy,
  );
  await page.close();
  await notSentThere();
  await cleanUp();
});
