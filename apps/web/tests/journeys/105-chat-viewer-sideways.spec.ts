/**
 * The chat's viewer on a phone, the same upright and sideways: the picture
 * fills the screen, a swipe goes to the next file, the other files come up
 * from below, a finger at the sides changes the brightness and the loudness,
 * a pull down closes, and the lock keeps touches out.
 */
import type { Page } from "@playwright/test";

import {
  DOCUMENT,
  drag,
  FILES,
  openChatWithFiles,
  viewerVideo,
} from "./chat-viewer/chatViewer";
import { expect, test } from "./support/test";

const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };

test.use({ viewport: UPRIGHT, hasTouch: true, isMobile: true });

const viewer = (page: Page, name: string) => page.getByRole("dialog", { name });
const button = (page: Page, name: string) =>
  page.getByRole("dialog").getByRole("button", { name, exact: true });
const plays = (page: Page) =>
  expect
    .poll(async () => (await viewerVideo(page)).playing, { timeout: 20_000 })
    .toBe(true);

/** Buttons that went by themselves are brought back with a tap. */
async function press(page: Page, name: string) {
  await expect(async () => {
    if (!(await button(page, name).isVisible()))
      await page.touchscreen.tap(page.viewportSize()!.width / 2, 80);
    // Given a second only, a busy machine was told the tap had failed after
    // it had been made, and it was made again.
    await button(page, name).tap({ timeout: 10_000 });
  }).toPass();
}

async function openWideVideo(page: Page) {
  await page.getByRole("button", { name: "Play video wide-video.mp4" }).tap();
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  await plays(page);
}

test("the video plays on when the phone is turned, and Back returns to the chat", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await expect
    .poll(async () => (await viewerVideo(page)).seconds)
    .toBeGreaterThan(1);

  await page.setViewportSize(SIDEWAYS);
  await expect(button(page, "Lock the screen")).toBeVisible();
  const turned = await viewerVideo(page);
  expect(turned.seconds).toBeGreaterThan(1);
  expect(turned.playing).toBe(true);
  await expect(button(page, "Settings")).toHaveCount(0);

  await page.setViewportSize(UPRIGHT);
  await press(page, "Pause");
  await expect(button(page, "Lock the screen")).toBeVisible();
  expect((await viewerVideo(page)).seconds).toBeGreaterThan(
    turned.seconds - 0.1,
  );

  await page.setViewportSize(SIDEWAYS);
  await press(page, "Back to the chat");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Play video wide-video.mp4" }),
  ).toBeVisible();
});

test("taps show and hide the buttons, and two at a side jump ten seconds", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await expect(button(page, "Mute")).toBeVisible();
  // They go by themselves while it plays.
  await expect(button(page, "Mute")).toBeHidden();
  await page.touchscreen.tap(422, 90);
  await expect(button(page, "Mute")).toBeVisible();
  await page.touchscreen.tap(422, 90);
  await expect(button(page, "Mute")).toBeHidden();

  const before = (await viewerVideo(page)).seconds;
  await page.touchscreen.tap(720, 200);
  await page.touchscreen.tap(720, 200);
  await expect
    // Shorter than nine seconds: playing on alone does not get there.
    .poll(async () => (await viewerVideo(page)).seconds, { timeout: 5_000 })
    .toBeGreaterThan(before + 9);
  await plays(page);

  await press(page, "Pause");
  await expect(button(page, "Play")).toBeVisible();
  await page.waitForTimeout(3_500);
  await expect(button(page, "Play")).toBeVisible();

  // The line: the video goes where the finger is.
  await page.touchscreen.tap(36 + 772 / 2, 342);
  await expect
    .poll(async () => Math.round((await viewerVideo(page)).seconds))
    .toBe(20);
});

test("sound and loudness carry over to the next file, and the last one is the end", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await drag(page, [
    { x: 760, y: 120 },
    { x: 760, y: 276 },
  ]);
  expect((await viewerVideo(page)).volume).toBeCloseTo(0.5, 1);
  await press(page, "Mute");
  expect((await viewerVideo(page)).muted).toBe(true);

  await press(page, "Turn sound on");
  // Pulled down to nothing, the speaker brings the loudness of before.
  await drag(
    page,
    [
      { x: 760, y: 80 },
      { x: 760, y: 380 },
    ],
    { stepMs: 40 },
  );
  expect((await viewerVideo(page)).volume).toBe(0);
  await press(page, "Turn sound on");
  expect((await viewerVideo(page)).volume).toBeCloseTo(0.5, 1);
  await press(page, "Mute");

  await press(page, "Next in this chat");
  await expect(viewer(page, "upright-video.mp4")).toBeVisible();
  await plays(page);
  const next = await viewerVideo(page);
  expect(next.muted).toBe(true);
  expect(next.volume).toBeCloseTo(0.5, 1);

  await press(page, "Next in this chat");
  await expect(viewer(page, "last-photo.png")).toBeVisible();
  await expect(button(page, "Next in this chat")).toBeDisabled();
  await expect(button(page, "Mute")).toHaveCount(0);
});

test("in the phone app, which dims its screen only for a video in its own full screen, a finger at the left still darkens the picture", async ({
  page,
  academy,
}) => {
  // The app as the page finds it: its screen stays as bright as it was.
  await page.addInitScript(() => {
    const listeners = new Set<(event: { data: string }) => void>();
    const capabilities = ["getBrightness", "setBrightness"].map((name) => ({
      path: `screen:${name}`,
      kind: "function",
    }));
    Object.assign(window, {
      NativeBridge: {
        addEventListener: (
          _type: string,
          listener: (event: { data: string }) => void,
        ) => listeners.add(listener),
        removeEventListener: (
          _type: string,
          listener: (event: { data: string }) => void,
        ) => listeners.delete(listener),
        postMessage: (message: string) => {
          const { id, operation } = JSON.parse(message);
          const data = JSON.stringify({
            type: "reply",
            operation,
            id,
            status: "success",
            result:
              operation === "init"
                ? {
                    protocolVersion: 1,
                    bridgeVersion: "1.0.0",
                    sessionId: "app",
                    capabilities,
                  }
                : 1,
          });
          setTimeout(() => {
            for (const listener of listeners) listener({ data });
          });
        },
      },
    });
  });
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  const shade = page.locator("[data-viewer-shade]");
  const darkness = () =>
    shade.evaluate((element) => Number(getComputedStyle(element).opacity));
  await expect(shade).toHaveCount(0);
  await drag(page, [
    { x: 90, y: 120 },
    { x: 90, y: 276 },
  ]);
  expect(await darkness()).toBeCloseTo(0.5, 1);

  // As dark on the next video and with the phone upright.
  await press(page, "Next in this chat");
  await expect(viewer(page, "upright-video.mp4")).toBeVisible();
  await plays(page);
  await page.setViewportSize(UPRIGHT);
  expect(await darkness()).toBeCloseTo(0.5, 1);

  // Upright, on a photo: the same way of the finger, from where it was.
  await press(page, "Next in this chat");
  await expect(viewer(page, "last-photo.png")).toBeVisible();
  await drag(page, [
    { x: 60, y: 400 },
    { x: 60, y: 478 },
  ]);
  expect(await darkness()).toBeCloseTo(0.75, 1);
  await drag(page, [
    { x: 60, y: 300 },
    { x: 60, y: 700 },
  ]);
  expect(await darkness()).toBeCloseTo(0.9, 1);
});

test("upright too: a swipe goes on, a side changes the loudness, the files come up, and the lock holds", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  // Hidden buttons stay hidden on the file a swipe brings.
  await expect(button(page, "Mute")).toBeHidden();
  await drag(page, [
    { x: 300, y: 300 },
    { x: 80, y: 300 },
  ]);
  await expect(viewer(page, "upright-video.mp4")).toBeVisible();
  await plays(page);
  await expect(button(page, "Mute")).toBeHidden();
  await drag(page, [
    { x: 340, y: 300 },
    { x: 340, y: 456 },
  ]);
  expect((await viewerVideo(page)).volume).toBeCloseTo(0.5, 1);

  // Too short a swipe springs back.
  await drag(
    page,
    [
      { x: 180, y: 300 },
      { x: 230, y: 300 },
    ],
    { stepMs: 40 },
  );
  await expect(viewer(page, "upright-video.mp4")).toBeVisible();

  await drag(page, [
    { x: 195, y: 600 },
    { x: 195, y: 470 },
  ]);
  const files = page.getByRole("group", { name: "All files in this chat" });
  await files.getByRole("button", { name: "wide-video.mp4" }).tap();
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  await plays(page);

  await press(page, "Lock the screen");
  await drag(page, [
    { x: 195, y: 300 },
    { x: 195, y: 600 },
  ]);
  await drag(page, [
    { x: 300, y: 300 },
    { x: 80, y: 300 },
  ]);
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  await expect(async () => {
    await page.touchscreen.tap(195, 300);
    await button(page, "Unlock the screen").tap({ timeout: 1_000 });
  }).toPass();
  await expect(button(page, "Lock the screen")).toBeVisible();

  // The reply is written in the chat: nothing of the message is here.
  for (const name of ["Reply", "Forward", "More options"])
    await expect(button(page, name)).toHaveCount(0);
});

test("a swipe, a tap and an arrow right after each other all count", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await page.getByRole("button", { name: "Open photo first-photo.png" }).tap();
  await expect(viewer(page, "first-photo.png")).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: object) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at ? [{ x: 0, y: 0, ...at, id: 1 }] : [],
    });
  const swipe = async (from: number, to: number) => {
    await touch("touchStart", { x: from, y: 300 });
    for (let step = 1; step <= 4; step += 1)
      await touch("touchMove", { x: from + ((to - from) * step) / 4, y: 300 });
    await touch("touchEnd");
  };
  const next = (await button(page, "Next in this chat").boundingBox())!;
  for (let round = 0; round < 3; round += 1) {
    await swipe(300, 80);
    // The picture is still on its way out.
    await touch("touchStart", { x: next.x + 20, y: next.y + 20 });
    await touch("touchEnd");
    await expect(viewer(page, "upright-video.mp4")).toBeVisible();
    await swipe(80, 300);
    await expect(viewer(page, "wide-video.mp4")).toBeVisible();
    await swipe(80, 300);
    await expect(viewer(page, "first-photo.png")).toBeVisible();
    await expect(button(page, "Lock the screen")).toBeVisible();
  }
});

test("the chat is left at the file last seen, where its message's menu has the rest", async ({
  page,
  academy,
}) => {
  const words = "Line after line of a long answer.\n".repeat(30);
  await openChatWithFiles(page, academy, [
    ...FILES.slice(0, 2),
    { ...FILES[2]!, words },
    { ...FILES[3]!, words },
  ]);
  const first = page.getByRole("button", {
    name: "Open photo first-photo.png",
  });
  const last = page.getByRole("button", { name: "Open photo last-photo.png" });
  await last.scrollIntoViewIfNeeded();
  await expect(first).not.toBeInViewport();
  await last.tap();
  await expect(viewer(page, "last-photo.png")).toBeVisible();
  for (const name of [
    "upright-video.mp4",
    "wide-video.mp4",
    "first-photo.png",
  ]) {
    await press(page, "Previous in this chat");
    await expect(viewer(page, name)).toBeVisible();
  }
  // Pulled down in the middle: closed.
  await drag(page, [
    { x: 195, y: 300 },
    { x: 195, y: 560 },
  ]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(first).toBeInViewport();
  await expect(last).not.toBeInViewport();

  // Held, as on a phone: the bar's three dots are the message's own menu.
  const photo = (await first.boundingBox())!;
  await drag(
    page,
    [{ x: photo.x + photo.width / 2, y: photo.y + photo.height / 2 }],
    { holdMs: 800 },
  );
  await page.getByRole("button", { name: "More options" }).tap();
  for (const name of [
    "React 👍",
    "Message info",
    "Forward",
    "Download",
    "Copy link",
    "Star",
    "Delete",
  ])
    await expect(
      page.getByRole("menuitem", { name, exact: true }),
    ).toBeVisible();
  await page.getByRole("menuitem", { name: "Reply", exact: true }).tap();
  await expect(
    page.getByRole("button", { name: "Cancel reply" }),
  ).toBeVisible();
});

test("the files come up with a pull, and one is picked by a tap or by sliding", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  const files = page.getByRole("group", { name: "All files in this chat" });
  const file = (name: string) => files.getByRole("button", { name });
  await drag(page, [
    { x: 422, y: 250 },
    { x: 422, y: 120 },
  ]);
  await expect(button(page, "Hide the files")).toBeVisible();
  await expect(files.getByRole("button")).toHaveCount(4);

  // A tap on the picture only puts them away.
  await page.touchscreen.tap(422, 80);
  await expect(button(page, "Show all files")).toBeVisible();
  await press(page, "Show all files");
  await file("upright-video.mp4").tap();
  await expect(viewer(page, "upright-video.mp4")).toBeVisible();
  await plays(page);

  await press(page, "Show all files");
  await expect(file("first-photo.png")).toBeInViewport();
  await page.waitForTimeout(400);
  const from = (await file("upright-video.mp4").boundingBox())!;
  const to = (await file("wide-video.mp4").boundingBox())!;
  const y = from.y + from.height / 2;
  await drag(
    page,
    [
      { x: from.x + from.width / 2, y },
      { x: to.x + to.width / 2, y },
    ],
    { holdMs: 400, stepMs: 20 },
  );
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  await expect(button(page, "Hide the files")).toBeVisible();
  await plays(page);
  await press(page, "Hide the files");

  // A photo: the same; no sound, so the files come up at the right as well.
  await press(page, "Previous in this chat");
  await expect(viewer(page, "first-photo.png")).toBeVisible();
  await expect(button(page, "Previous in this chat")).toBeDisabled();
  await drag(page, [
    { x: 720, y: 250 },
    { x: 720, y: 120 },
  ]);
  await expect(button(page, "Hide the files")).toBeVisible();
  // The file itself is asked for, as it was sent (Chrome does not open the
  // test storage's address, so it is answered here).
  await page.route(/\/v1\/chat\/uploads\/[^/?]+\?.*download=/u, (route) =>
    route.fulfill({
      headers: {
        "content-disposition": 'attachment; filename="first-photo.png"',
      },
      body: "",
    }),
  );
  const download = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("link", { name: "Download" }).tap();
  expect((await download).suggestedFilename()).toBe("first-photo.png");
  await expect(viewer(page, "first-photo.png")).toBeVisible();
});

test("the lock keeps every touch out until it is opened", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await press(page, "Lock the screen");
  await expect(button(page, "Mute")).toBeHidden();
  await page.touchscreen.tap(422, 195);
  await drag(page, [
    { x: 422, y: 250 },
    { x: 422, y: 120 },
  ]);
  await drag(page, [
    { x: 760, y: 120 },
    { x: 760, y: 276 },
  ]);
  const locked = await viewerVideo(page);
  expect(locked.playing).toBe(true);
  expect(locked.volume).toBe(1);
  await expect(button(page, "Hide the files")).toHaveCount(0);
  await page.goBack();
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  // Pressed again as each one arrives, before the page has drawn anything.
  const chat = page.url();
  await page.evaluate(() => {
    let more = 3;
    const again = () => {
      if (more-- > 0) history.back();
      else window.removeEventListener("popstate", again);
    };
    window.addEventListener("popstate", again);
    history.back();
  });
  await page.waitForTimeout(1_000);
  expect(page.url()).toBe(chat);
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();

  await expect(async () => {
    await page.touchscreen.tap(422, 195);
    await button(page, "Unlock the screen").tap({ timeout: 1_000 });
  }).toPass();
  await expect(button(page, "Lock the screen")).toBeVisible();
  await press(page, "Back to the chat");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the first tap on Unlock counts after the phone took a finger away", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await press(page, "Lock the screen");
  await expect(button(page, "Unlock the screen")).toBeVisible();
  // Right after it, a second press on the button does not count.
  await page.waitForTimeout(600);
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchCancel" | "touchEnd",
    at?: object,
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at ? [{ x: 0, y: 0, ...at, id: 1 }] : [],
    });
  // The phone's own swipe from the edge: the finger never comes up.
  await touch("touchStart", { x: 422, y: 195 });
  await touch("touchCancel");
  await expect(button(page, "Unlock the screen")).toBeVisible();
  const place = (await button(page, "Unlock the screen").boundingBox())!;
  await touch("touchStart", {
    x: place.x + place.width / 2,
    y: place.y + place.height / 2,
  });
  await touch("touchEnd");
  await expect(button(page, "Lock the screen")).toBeVisible();
});

test("the full screen button of an upright phone opens the same viewer", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await expect(async () => {
    if (!(await button(page, "Turn the picture sideways").isVisible()))
      await page.touchscreen.tap(195, 260);
    await button(page, "Turn the picture sideways").tap({ timeout: 1_000 });
  }).toPass();
  await expect(button(page, "Leave full screen")).toBeVisible();
  await plays(page);
  await expect(async () => {
    if (!(await button(page, "Leave full screen").isVisible()))
      await page.touchscreen.tap(195, 260);
    await button(page, "Leave full screen").tap({ timeout: 1_000 });
  }).toPass();
  await expect(button(page, "Leave full screen")).toHaveCount(0);
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement === null)).toBe(
    true,
  );
});

test("the keys work in it too", async ({ page, academy }) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await expect(button(page, "Mute")).toBeVisible();
  await page.keyboard.press("m");
  await expect.poll(async () => (await viewerVideo(page)).muted).toBe(true);
  await page.keyboard.press("ArrowUp");
  await expect(
    page
      .getByRole("group", { name: "All files in this chat" })
      .getByRole("button", { name: "wide-video.mp4" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "Show all files")).toBeFocused();
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a document in between does not bring the sound back", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy, [FILES[1]!, DOCUMENT, FILES[2]!]);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await press(page, "Mute");
  await press(page, "Next in this chat");
  await expect(viewer(page, "notes.txt")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer(page, "upright-video.mp4")).toBeVisible();
  await plays(page);
  expect((await viewerVideo(page)).muted).toBe(true);

  // A finger comes back the same way: over the document it is a swipe too.
  await drag(page, [
    { x: 250, y: 200 },
    { x: 600, y: 200 },
  ]);
  await expect(viewer(page, "notes.txt")).toBeVisible();
  await drag(page, [
    { x: 250, y: 200 },
    { x: 600, y: 200 },
  ]);
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
});

test("two slower taps at a side jump, and the buttons stay as they were", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await press(page, "Pause");
  await expect(button(page, "Play")).toBeVisible();
  const before = (await viewerVideo(page)).seconds;
  // 270 ms apart: after the wait for one tap, still in time for two.
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchEnd", timestamp: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      timestamp,
      touchPoints: type === "touchStart" ? [{ x: 720, y: 200, id: 1 }] : [],
    });
  const start = Date.now() / 1000;
  await touch("touchStart", start);
  await touch("touchEnd", start + 0.01);
  await page.waitForTimeout(255);
  await touch("touchStart", start + 0.27);
  await touch("touchEnd", start + 0.28);
  await expect
    .poll(async () => (await viewerVideo(page)).seconds)
    .toBeGreaterThan(before + 9);
  await page.waitForTimeout(400);
  await expect(button(page, "Play")).toBeVisible();
});

test("where a page cannot change the volume, a pull for it does not close the video", async ({
  page,
  academy,
}) => {
  // As on an iPhone: the page sets a volume and nothing changes.
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "volume", {
      get: () => 1,
      set: () => undefined,
    });
  });
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await drag(page, [
    { x: 330, y: 300 },
    { x: 330, y: 520 },
  ]);
  await page.waitForTimeout(600);
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
  // In the middle it still does.
  await drag(page, [
    { x: 195, y: 300 },
    { x: 195, y: 520 },
  ]);
  await expect(viewer(page, "wide-video.mp4")).toHaveCount(0);
});

test("a file closed without going to another leaves the chat where it was", async ({
  page,
  academy,
}) => {
  // Short lines, so the message is not folded: far longer than the screen.
  await openChatWithFiles(page, academy, [
    { ...FILES[0]!, words: "word\n".repeat(150) },
    FILES[3]!,
  ]);
  const first = page.getByRole("button", {
    name: "Open photo first-photo.png",
  });
  const last = page.getByRole("button", { name: "Open photo last-photo.png" });
  await first.scrollIntoViewIfNeeded();
  const before = (await first.boundingBox())!.y;
  await first.tap();
  await expect(viewer(page, "first-photo.png")).toBeVisible();
  await press(page, "Back to the chat");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(600);
  expect(Math.abs((await first.boundingBox())!.y - before)).toBeLessThan(3);

  // Gone to from another file, the photo is there, not the middle of its words.
  await last.scrollIntoViewIfNeeded();
  await expect(first).not.toBeInViewport();
  await last.tap();
  await press(page, "Previous in this chat");
  await expect(viewer(page, "first-photo.png")).toBeVisible();
  await press(page, "Back to the chat");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(first).toBeInViewport();
});

test("code wider than the screen in a file's words is scrolled, and the file stays", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy, [
    { ...FILES[0]!, words: "```js\n" + "const a = 1; ".repeat(20) + "\n```" },
    FILES[3]!,
  ]);
  await page.getByRole("button", { name: "Open photo first-photo.png" }).tap();
  const open = viewer(page, "first-photo.png");
  const code = open.locator("pre");
  const at = (await code.boundingBox())!;
  const y = at.y + Math.min(at.height / 2, 20);
  await drag(page, [
    { x: 300, y },
    { x: 80, y },
  ]);
  await page.waitForTimeout(600);
  await expect(open).toBeVisible();
  expect(await code.evaluate((pre) => pre.scrollLeft)).toBeGreaterThan(50);
});

test("an arrow key during a swipe to a document still shows the document", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy, [FILES[0]!, DOCUMENT]);
  await page.getByRole("button", { name: "Open photo first-photo.png" }).tap();
  await expect(viewer(page, "first-photo.png")).toBeVisible();
  // Pressed while the photo is still on its way out (180 ms).
  await page.evaluate(() =>
    window.addEventListener(
      "pointerup",
      () =>
        setTimeout(
          () =>
            document.body.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "ArrowRight",
                bubbles: true,
              }),
            ),
          40,
        ),
      { once: true },
    ),
  );
  await drag(page, [
    { x: 330, y: 300 },
    { x: 60, y: 300 },
  ]);
  const notes = viewer(page, "notes.txt");
  await expect(notes).toBeVisible();
  await page.waitForTimeout(400);
  await expect(notes.locator("pre").first()).toBeInViewport();
});

test("F leaves the viewer's full screen again", async ({ page, academy }) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  const isFull = () => page.evaluate(() => document.fullscreenElement !== null);
  await page.keyboard.press("f");
  await expect(button(page, "Leave full screen")).toBeVisible();
  await expect.poll(isFull).toBe(true);
  await page.keyboard.press("f");
  await expect.poll(isFull).toBe(false);
  await expect(button(page, "Leave full screen")).toHaveCount(0);
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
});

test("a held Enter does not unlock, and Back waits after every unlocking", async ({
  page,
  academy,
}) => {
  await openChatWithFiles(page, academy);
  await openWideVideo(page);
  await page.setViewportSize(SIDEWAYS);
  await button(page, "Lock the screen").focus();
  // Down again and again without an up, as a held key repeats.
  for (let time = 0; time < 14; time += 1) {
    await page.keyboard.down("Enter");
    await page.waitForTimeout(70);
  }
  await page.keyboard.up("Enter");
  await expect(button(page, "Unlock the screen")).toBeVisible();

  // Unlocked, locked, unlocked: the first one's wait must not end the last's.
  await page.waitForTimeout(600);
  await button(page, "Unlock the screen").tap();
  await page.waitForTimeout(520);
  await button(page, "Lock the screen").tap();
  await page.waitForTimeout(520);
  await button(page, "Unlock the screen").tap();
  await page.evaluate(() => window.history.back());
  await page.waitForTimeout(300);
  await expect(viewer(page, "wide-video.mp4")).toBeVisible();
});
