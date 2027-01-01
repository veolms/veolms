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
  return { roomId, title, course };
}

async function letEveryoneWrite(page: Page, roomId: string) {
  const open = await page.request.patch(
    `${API}/chat/rooms/${roomId}/settings`,
    { data: { postingPolicy: "everyone" } },
  );
  expect(open.ok(), await open.text()).toBe(true);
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

test("a press on Send as the photo editor finishes opening still sends the photo", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  // The editor's code comes late, as on a slow connection.
  const editor = "/src/chat/media-editor/index.ts";
  let arrive = () => {};
  const late = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(`**${editor}*`, async (route) => {
    await late;
    await route.continue();
  });
  const { roomId } = await openGroupChat(page, academy);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Photos & videos" }).click();
  await (
    await chooser
  ).setFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(
    page.getByRole("status", { name: "Opening the preview" }),
  ).toBeVisible();

  // The button goes down, the editor is ready, and only then it comes up.
  await page.getByRole("button", { name: "Send", exact: true }).hover();
  await page.mouse.down();
  arrive();
  await page.evaluate(async (code) => {
    await import(code);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }, editor);
  await page.mouse.up();

  await expect(page.getByRole("region", { name: "Files to send" })).toHaveCount(
    0,
  );
  await expect
    .poll(
      async () =>
        (await serverMessages(page, roomId)).filter((message) =>
          message.attachments.some((file) => file.kind === "image"),
        ).length,
      { timeout: 45_000 },
    )
    .toBe(1);
});

test("a press on Send that waits while the page is busy opening the photo editor still sends the photo", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  // The editor's code comes late, and keeps the page busy as it starts, until
  // a press is waiting (Chrome can tell).
  let arrive = () => {};
  const late = new Promise<void>((resolve) => (arrive = resolve));
  await page.route("**/src/chat/media-editor/index.ts*", async (route) => {
    await late;
    const response = await route.fetch();
    const busy = `
      console.log("busy");
      const until = performance.now() + 10_000;
      while (!navigator.scheduling.isInputPending() && performance.now() < until);
    `;
    await route.fulfill({ response, body: (await response.text()) + busy });
  });
  const { roomId } = await openGroupChat(page, academy);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Photos & videos" }).click();
  await (
    await chooser
  ).setFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(
    page.getByRole("status", { name: "Opening the preview" }),
  ).toBeVisible();

  // The button goes down while the page is busy, so the page hears of the
  // press only once the editor is ready.
  await page.getByRole("button", { name: "Send", exact: true }).hover();
  const busy = page.waitForEvent("console", (said) => said.text() === "busy");
  arrive();
  await busy;
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();

  await expect(page.getByRole("region", { name: "Files to send" })).toHaveCount(
    0,
  );
  await expect
    .poll(
      async () =>
        (await serverMessages(page, roomId)).filter((message) =>
          message.attachments.some((file) => file.kind === "image"),
        ).length,
      { timeout: 45_000 },
    )
    .toBe(1);
});

test("on a shared computer, a message of the page still open does not go out as the person who signed in meanwhile", async ({
  page,
  context,
  academy,
}) => {
  const { roomId, course } = await openGroupChat(page, academy);
  await letEveryoneWrite(page, roomId);
  const next = await academy.createLearner("nextperson");
  await academy.giveCourse(next, course);
  // Someone else signs in; this page hears of it only after the message.
  let hear = () => {};
  const sending = new Promise<void>((resolve) => (hear = resolve));
  await page.route(`${API}/auth/me`, async (route) => {
    await sending;
    await route.fallback();
  });
  await academy.signInAs(next);
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/chat/rooms/${roomId}/messages`),
  );
  const box = page.getByRole("textbox", { name: "Type a message" });
  await box.fill("from the first person");
  await box.press("Enter");
  await answered;
  expect(await serverMessages(page, roomId)).toEqual([]);
  hear();
  // The page is now the next person's, without the other one's message.
  await expect(page.getByText("from the first person")).toHaveCount(0);
  await page.close();

  // It waited on the device for the person who wrote it.
  await academy.signInAsAdmin();
  const again = await openAppAgain(context);
  await expect
    .poll(async () => (await serverMessages(again, roomId)).length, {
      timeout: 45_000,
    })
    .toBe(1);
  const [sent] = await serverMessages(again, roomId);
  expect(sent!.body).toBe("from the first person");
  expect(sent!.sender!.id).not.toBe(next.userId);
});

test("on a shared computer, words typed but not sent are gone from the box once someone else is signed in", async ({
  page,
  academy,
}) => {
  const { roomId, course } = await openGroupChat(page, academy);
  await letEveryoneWrite(page, roomId);
  const next = await academy.createLearner("nextperson");
  await academy.giveCourse(next, course);
  const box = page.getByRole("textbox", { name: "Type a message" });
  await box.fill("only typed by the first person");

  await academy.signInAs(next);
  const heard = page.waitForResponse(`${API}/auth/me`);
  // As another tab of this browser tells it.
  await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage")));
  await heard;
  await expect(box).toHaveValue("");
  // Nor do they come back from what this device keeps.
  await page.reload();
  await expect(box).toBeVisible();
  await expect(box).toHaveValue("");
});

test("on a shared computer, words typed but not sent stay with their writer when the page is opened again as someone else", async ({
  page,
  academy,
}) => {
  const { roomId, course } = await openGroupChat(page, academy);
  await letEveryoneWrite(page, roomId);
  const next = await academy.createLearner("nextperson");
  await academy.giveCourse(next, course);
  const box = page.getByRole("textbox", { name: "Type a message" });
  await box.fill("only typed by the first person");
  await expect
    .poll(() => page.evaluate(() => JSON.stringify({ ...localStorage })))
    .toContain("only typed by the first person");

  // The same person opens the page again: the words are still there.
  await page.reload();
  await expect(box).toHaveValue("only typed by the first person");

  // Someone else is signed in when it opens; nobody signed out here.
  await academy.signInAs(next);
  const opened = page.waitForResponse(`${API}/auth/me`);
  await page.reload();
  expect(await (await opened).text()).toContain(next.userId);
  await expect(box).toBeVisible();
  await expect(box).toHaveValue("");
});

test("the menu opened on a message while it is being sent stays open once it is sent", async ({
  page,
  academy,
}) => {
  await openGroupChat(page, academy);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/chat\/rooms\/[^/]+\/messages$/u, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  const box = page.getByRole("textbox", { name: "Type a message" });
  await box.fill("on its way");
  await box.press("Enter");
  await page
    .getByRole("log", { name: "Messages" })
    .getByText("on its way")
    .click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Reply" })).toBeVisible();
  const info = page.getByRole("menuitem", { name: "Message info" });
  await expect(info).toHaveCount(0);

  release();
  // Only a sent message has its info: the same menu, now for the sent one.
  await expect(info).toBeVisible();
  await page.getByRole("menuitem", { name: "Reply" }).click();
  await expect(
    page.getByRole("button", { name: "Cancel reply" }),
  ).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("a message still uploading can be discarded", async ({
    page,
    context,
    academy,
  }) => {
    const store = await keepChatFiles(context);
    const { roomId } = await openGroupChat(page, academy);
    store.holdUploads = true;
    await startRecording(page);
    await page.getByRole("button", { name: "Send voice message" }).tap();
    const log = page.getByRole("log", { name: "Messages" });
    await expect(log.getByRole("img", { name: "Sending" })).toBeVisible();
    await log.getByRole("button", { name: "Message options" }).tap();
    await page.getByRole("menuitem", { name: "Delete" }).tap();
    await expect(log.getByRole("img", { name: "Sending" })).toHaveCount(0);
    expect(await serverVoiceMessages(page, roomId)).toEqual([]);
  });
});

/** A text message sent while nothing gets through; `reconnect` brings it back. */
async function writeWithoutInternet(
  page: Page,
  context: BrowserContext,
  text: string,
) {
  const reconnect = await cutTheLine(context);
  await page.getByRole("textbox", { name: "Type a message" }).fill(text);
  await page.keyboard.press("Enter");
  await expect(waiting(page)).toBeVisible({ timeout: 30_000 });
  return reconnect;
}

const textsOnServer = async (page: Page, roomId: string) =>
  (await serverMessages(page, roomId)).map((message) => message.body);

test("signing out asks about a chat message that is not sent, and keeps it when that fails", async ({
  page,
  context,
  academy,
}) => {
  const { roomId } = await openGroupChat(page, academy);
  const reconnect = await writeWithoutInternet(page, context, "Not lost");
  await page
    .getByRole("button", { name: /Open profile menu$/u })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Sign out?" })
      .getByText("1 thing you did here is not sent yet"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out and delete" }).click();
  await expect(page.getByText(/still signed in/iu).first()).toBeVisible();

  await page.close();
  await reconnect();
  const again = await openAppAgain(context);
  await expect
    .poll(() => textsOnServer(again, roomId), { timeout: 45_000 })
    .toContain("Not lost");
});

test("a chat message that waits outlives a session that ran out", async ({
  page,
  context,
  academy,
}) => {
  const { roomId } = await openGroupChat(page, academy);
  const reconnect = await writeWithoutInternet(page, context, "Still mine");
  await context.clearCookies();
  await reconnect();
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Type a message" }),
  ).toHaveCount(0);

  await academy.signInAsAdmin();
  const again = await openAppAgain(context);
  await expect
    .poll(() => textsOnServer(again, roomId), { timeout: 45_000 })
    .toContain("Still mine");
});

test("a chat message that waits is neither seen nor sent by another account, and goes once its writer is back", async ({
  page,
  context,
  academy,
}) => {
  const { roomId, course } = await openGroupChat(page, academy);
  await letEveryoneWrite(page, roomId);
  const next = await academy.createLearner("chat_next_person");
  await academy.giveCourse(next, course);
  const reconnect = await writeWithoutInternet(page, context, "Not for them");
  await page.close();
  await reconnect();
  await academy.signInAs(next);
  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  await expect(
    other.getByRole("textbox", { name: "Type a message" }),
  ).toBeVisible();
  // Long enough for the app to take up what waits.
  await other.waitForTimeout(8_000);
  await expect(other.getByText("Not for them")).toHaveCount(0);
  expect(await textsOnServer(other, roomId)).not.toContain("Not for them");
  await other.close();

  await academy.signInAsAdmin();
  const again = await openAppAgain(context);
  await expect
    .poll(() => textsOnServer(again, roomId), { timeout: 45_000 })
    .toEqual(["Not for them"]);
});
