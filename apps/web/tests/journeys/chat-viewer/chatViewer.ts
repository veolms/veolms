/**
 * A course chat with a photo, a wide video, an upright video and another
 * photo in it, opened by a learner: for what a person does in its viewer.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, type Page } from "@playwright/test";

import { API, keepChatFiles } from "../support/chatFiles";
import { CONTROL_URL, WEB_URL } from "../support/ports";
import type { Academy } from "../support/test";

const file = (name: string) =>
  readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), name),
  );

const PHOTO = { mimeType: "image/png", kind: "image", bytes: "wide-photo.png" };
const VIDEO = { mimeType: "video/mp4", kind: "video" };

/** In the order they were sent; `words` go with one in its message. */
export const FILES: TestFile[] = [
  { ...PHOTO, name: "first-photo.png", width: 1280, height: 720 },
  {
    ...VIDEO,
    name: "wide-video.mp4",
    bytes: "wide-video.mp4",
    width: 320,
    height: 180,
    durationMs: 40_000,
  },
  {
    ...VIDEO,
    name: "upright-video.mp4",
    bytes: "../support/upright-video.mp4",
    width: 360,
    height: 640,
    durationMs: 8_000,
  },
  { ...PHOTO, name: "last-photo.png", width: 1280, height: 720 },
];

interface TestFile {
  name: string;
  kind: string;
  mimeType: string;
  bytes: string;
  width?: number;
  height?: number;
  durationMs?: number;
  words?: string;
}

async function post<T>(page: Page, url: string, data: object): Promise<T> {
  const response = await page.request.post(`${API}${url}`, { data });
  const body = await response.text();
  expect(response.ok(), `${url}: ${body}`).toBe(true);
  return (JSON.parse(body) as { data: T }).data;
}

/** A document, for a chat that has one among its photos and videos. */
export const DOCUMENT = {
  name: "notes.txt",
  kind: "file",
  mimeType: "text/plain",
  bytes: "chatViewer.ts",
};

export async function openChatWithFiles(
  page: Page,
  academy: Academy,
  files: TestFile[] = FILES,
) {
  await keepChatFiles(page.context());
  // Videos are answered in parts, as real storage does: without it a video
  // cannot be moved to another moment.
  await page.context().route(/\/protected\/chat\/.+\.mp4/u, async (route) => {
    const key = decodeURIComponent(new URL(route.request().url()).pathname);
    const stored = await fetch(
      `${CONTROL_URL}/storage/objects?key=${encodeURIComponent(key.slice(1))}`,
    );
    const { base64 } = (await stored.json()) as { base64: string };
    const bytes = Buffer.from(base64, "base64");
    const range = route.request().headers()["range"];
    const [, first = "0", last] =
      /^bytes=(\d+)-(\d*)$/u.exec(range ?? "") ?? [];
    const from = Number(first);
    const to = last ? Number(last) : bytes.length - 1;
    await route.fulfill({
      status: range ? 206 : 200,
      headers: {
        "accept-ranges": "bytes",
        "access-control-allow-credentials": "true",
        "access-control-allow-origin": WEB_URL,
        "content-range": `bytes ${from}-${to}/${bytes.length}`,
        "content-type": "video/mp4",
      },
      body: bytes.subarray(from, to + 1),
    });
  });
  const course = await academy.createCourse({
    title: "Files Course",
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const { room } = await post<{ room: { id: string } }>(
    page,
    `/chat/courses/${course.id}/room`,
    {},
  );
  const opened = await page.request.patch(
    `${API}/chat/rooms/${room.id}/settings`,
    { data: { postingPolicy: "everyone" } },
  );
  expect(opened.ok(), await opened.text()).toBe(true);
  // Sent by a learner of its own: a person may only send so many an hour.
  const learner = await academy.signedInLearner("sender");
  await academy.giveCourse(learner, course);
  for (const { name, kind, mimeType, bytes, words = "", ...shape } of files) {
    const content = file(bytes);
    const upload = await post<{ uploadId: string; uploadUrl: string }>(
      page,
      `/chat/rooms/${room.id}/uploads`,
      { kind, name, mimeType, size: content.length, ...shape },
    );
    const stored = await fetch(`${CONTROL_URL}/storage/uploads`, {
      method: "POST",
      body: JSON.stringify({
        url: upload.uploadUrl,
        base64: content.toString("base64"),
      }),
    });
    expect(stored.ok).toBe(true);
    await post(page, `/chat/uploads/${upload.uploadId}/complete`, {});
    await post(page, `/chat/rooms/${room.id}/messages`, {
      clientId: crypto.randomUUID(),
      body: words,
      attachmentIds: [upload.uploadId],
    });
  }
  await page.goto(`/chat/${room.id}`);
}

export interface Place {
  x: number;
  y: number;
}

/** One finger from place to place, resting `holdMs` first. */
export async function drag(
  page: Page,
  places: Place[],
  { holdMs = 0, stepMs = 0, lift = true } = {},
) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, point?: Place) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: point ? [{ ...point, id: 1 }] : [],
    });
  const [start, ...rest] = places as [Place, ...Place[]];
  await send("touchStart", start);
  if (holdMs > 0) await page.waitForTimeout(holdMs);
  let from = start;
  for (const to of rest) {
    for (let step = 1; step <= 8; step += 1) {
      await send("touchMove", {
        x: from.x + ((to.x - from.x) * step) / 8,
        y: from.y + ((to.y - from.y) * step) / 8,
      });
      if (stepMs > 0) await page.waitForTimeout(stepMs);
    }
    from = to;
  }
  const up = async () => {
    await send("touchEnd");
    await cdp.detach();
    // A person's next touch is not in the same moment.
    await page.waitForTimeout(500);
  };
  if (lift) await up();
  return up;
}

/** The viewer's video, as it plays. */
export const viewerVideo = (page: Page) =>
  page
    .getByRole("dialog")
    .locator("video[src], video")
    .first()
    .evaluate((element) => {
      const video = element as HTMLVideoElement;
      return {
        playing: !video.paused && !video.ended && video.readyState > 2,
        seconds: video.currentTime,
        muted: video.muted,
        volume: video.volume,
        rate: video.playbackRate,
      };
    });
