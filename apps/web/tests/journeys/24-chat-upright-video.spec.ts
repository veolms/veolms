import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Page, Route } from "@playwright/test";

import { CONTROL_URL, PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

/** 8 seconds filmed upright on a phone (360×640), with sound. */
const UPRIGHT_VIDEO = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "support/upright-video.mp4",
  ),
);
const NAME = "upright-video.mp4";

/** The test API's object storage (the address its signed links point to). */
const STORAGE = /^http:\/\/127\.0\.0\.1:9\//u;

async function send<T>(page: Page, method: "post", url: string, data?: object) {
  const response = await page.request[method](url, data ? { data } : {});
  const body = await response.text();
  expect(response.ok(), `${url}: ${body}`).toBe(true);
  return (JSON.parse(body) as { data: T }).data;
}

/**
 * The administrator sends the video in a course's chat, as the app does:
 * an upload link, the file sent to it, the upload confirmed, the message.
 */
async function sendUprightVideo(page: Page, roomId: string) {
  const upload = await send<{ uploadId: string; uploadUrl: string }>(
    page,
    "post",
    `${API}/chat/rooms/${roomId}/uploads`,
    {
      kind: "video",
      name: NAME,
      mimeType: "video/mp4",
      size: UPRIGHT_VIDEO.length,
      width: 360,
      height: 640,
      durationMs: 8000,
    },
  );
  // The test server stands in for the bucket that receives the file.
  const stored = await fetch(`${CONTROL_URL}/storage/uploads`, {
    method: "POST",
    body: JSON.stringify({ url: upload.uploadUrl }),
  });
  expect(stored.ok).toBe(true);
  await send(
    page,
    "post",
    `${API}/chat/uploads/${upload.uploadId}/complete`,
    {},
  );
  await send(page, "post", `${API}/chat/rooms/${roomId}/messages`, {
    clientId: crypto.randomUUID(),
    body: "",
    attachmentIds: [upload.uploadId],
  });
}

/** The video playing in the viewer: whether it plays, aloud, how fast. */
const viewerVideo = (page: Page) =>
  page
    .getByRole("dialog", { name: NAME })
    .locator("video")
    .evaluate((v) => {
      const video = v as HTMLVideoElement;
      return {
        playing: !video.paused && video.currentTime > 0,
        muted: video.muted,
        rate: video.playbackRate,
      };
    });

test("an upright phone video sent in a chat plays with all its controls on a laptop", async ({
  page,
  academy,
}) => {
  // A laptop window: the upright video gets a narrow frame in the viewer.
  await page.setViewportSize({ width: 1280, height: 620 });
  // Muted in a lesson earlier; a chat video keeps its own sound.
  await page.addInitScript(() =>
    localStorage.setItem("veolms-player-muted", "true"),
  );
  // The test API's storage keeps no files a browser can fetch: the bucket
  // and the CDN in front of it are played here. The player reads the video
  // from the CDN; the API's own read (the bubble's still picture) is let
  // through to the API, which decides who may open the file, and answered
  // with the file instead of the signed link to the bucket (on a port
  // Chrome refuses outright).
  const serveVideo = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "video/mp4",
      body: UPRIGHT_VIDEO,
    });
  await page.route(
    new RegExp(`:${PORTS.cdn}/protected/chat/.+\\.mp4`, "u"),
    serveVideo,
  );
  await page.route(/\/v1\/chat\/uploads\/[^/?]+(\?.*)?$/u, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const location = response.headers().location ?? "";
    if (!STORAGE.test(location)) return route.fulfill({ response });
    return serveVideo(route);
  });

  const course = await academy.createCourse({
    title: "Upright Video Course",
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const { room } = await send<{ room: { id: string } }>(
    page,
    "post",
    `${API}/chat/courses/${course.id}/room`,
  );
  await sendUprightVideo(page, room.id);

  await page.goto(`/chat/${room.id}`);
  await page.getByRole("button", { name: `Play video ${NAME}` }).click();
  const viewer = page.getByRole("dialog", { name: NAME });
  await expect(viewer).toBeVisible();
  await expect
    .poll(async () => (await viewerVideo(page)).playing, {
      message: "the video plays",
      timeout: 30_000,
    })
    .toBe(true);
  expect((await viewerVideo(page)).muted).toBe(false);

  // The controls show over the video.
  const picture = viewer.getByRole("button", {
    name: "Play or pause video; tap to show controls",
  });
  await picture.hover();

  // It plays aloud, and the button says so (it showed "muted").
  // ("Volume" on the narrow player, which opens a slider beside it.)
  const sound = viewer.getByRole("button", { name: /^(Mute|Volume)$/u });
  await expect(sound.locator('[data-mute-icon="sound"] svg')).toBeVisible();
  await expect(sound.locator('[data-mute-icon="muted"] svg')).toBeHidden();

  // Settings: a faster speed.
  await viewer.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("menuitem", { name: /Playback speed/u }).click();
  await page.getByRole("menuitemradio", { name: /^1\.5/u }).first().click();
  await expect.poll(async () => (await viewerVideo(page)).rate).toBe(1.5);
  // Escape closes the menu, not the viewer.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(viewer).toBeVisible();

  // Full screen and back. The button used to sit under the time, which
  // took the press.
  await picture.hover({ position: { x: 12, y: 12 } });
  const fullscreen = viewer.getByRole("button", { name: "Toggle fullscreen" });
  await fullscreen.click();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
    .toBe(true);
  await page.mouse.move(640, 300);
  await fullscreen.click();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
    .toBe(false);

  // Still aloud (the 8-second video may have ended by now).
  expect((await viewerVideo(page)).muted).toBe(false);
});
