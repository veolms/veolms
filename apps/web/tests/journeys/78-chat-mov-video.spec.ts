/**
 * A MOV file (an iPhone or Mac recording) sent in a chat plays. Chrome plays
 * it but does not claim its type, and the player took that to mean a stream
 * it could not read.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Page, Route } from "@playwright/test";

import { CONTROL_URL, PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

/** The upright test video in a MOV box, as an iPhone records. */
const MOV_VIDEO = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "support/upright-video.mov",
  ),
);
const NAME = "recording.mov";

/** The test API's object storage (the address its signed links point to). */
const STORAGE = /^http:\/\/127\.0\.0\.1:9\//u;

async function send<T>(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { data });
  const body = await response.text();
  expect(response.ok(), `${url}: ${body}`).toBe(true);
  return (JSON.parse(body) as { data: T }).data;
}

/** The administrator sends the file in a course's chat, as the app does. */
async function sendMovVideo(page: Page, roomId: string) {
  const upload = await send<{ uploadId: string; uploadUrl: string }>(
    page,
    `${API}/chat/rooms/${roomId}/uploads`,
    {
      kind: "video",
      name: NAME,
      mimeType: "video/quicktime",
      size: MOV_VIDEO.length,
      width: 360,
      height: 640,
      durationMs: 8000,
    },
  );
  const stored = await fetch(`${CONTROL_URL}/storage/uploads`, {
    method: "POST",
    body: JSON.stringify({ url: upload.uploadUrl }),
  });
  expect(stored.ok).toBe(true);
  await send(page, `${API}/chat/uploads/${upload.uploadId}/complete`, {});
  await send(page, `${API}/chat/rooms/${roomId}/messages`, {
    clientId: crypto.randomUUID(),
    body: "",
    attachmentIds: [upload.uploadId],
  });
}

test("a MOV video sent in a chat plays", async ({ page, academy }) => {
  const serveVideo = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "video/quicktime",
      body: MOV_VIDEO,
    });
  await page.route(
    new RegExp(`:${PORTS.cdn}/protected/chat/.+\\.mov`, "u"),
    serveVideo,
  );
  await page.route(/\/v1\/chat\/uploads\/[^/?]+(\?.*)?$/u, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const location = response.headers().location ?? "";
    if (!STORAGE.test(location)) return route.fulfill({ response });
    return serveVideo(route);
  });

  const course = await academy.createCourse({
    title: "MOV Video Course",
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const { room } = await send<{ room: { id: string } }>(
    page,
    `${API}/chat/courses/${course.id}/room`,
    {},
  );
  await sendMovVideo(page, room.id);

  await page.goto(`/chat/${room.id}`);
  await page.getByRole("button", { name: `Play video ${NAME}` }).click();
  const viewer = page.getByRole("dialog", { name: NAME });
  await expect
    .poll(
      () =>
        viewer.locator("video").evaluate((element) => {
          const video = element as HTMLVideoElement;
          return !video.paused && video.currentTime > 0;
        }),
      { message: "the MOV plays", timeout: 30_000 },
    )
    .toBe(true);
});
