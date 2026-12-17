/**
 * Answers a lesson video's multipart upload from the test, so a journey can
 * hold it, make a part fail, and let it go on. Storage and transcoding are
 * outside VeoLMS: the real API saves the lesson, only the transfer is
 * answered here, with an asset that is already queued (the same stand-in
 * 07-phased-video.spec.ts uses).
 */
import type { BrowserContext } from "@playwright/test";

import { PORTS } from "./ports";

const CORS = {
  "access-control-allow-origin": `http://127.0.0.1:${PORTS.web}`,
  "access-control-allow-credentials": "true",
};

export const VIDEO_FILE = {
  name: "new-lesson.mp4",
  mimeType: "video/mp4",
  buffer: Buffer.from("test video"),
};

export interface VideoUploadStub {
  /** Lets a held upload start. */
  release: () => void;
  /** What storage answers to each part, in turn; 200 once the list is used. */
  partAnswers: number[];
  /** How many times storage was asked for the part. */
  partRequests: () => number;
}

/**
 * Answers the upload of a new video with `mediaId`. While held, the upload
 * cannot start (it waits at "Uploading…").
 */
export async function stubVideoUpload(
  context: BrowserContext,
  mediaId: string,
  options: { held?: boolean; partAnswers?: number[] } = {},
): Promise<VideoUploadStub> {
  let release: () => void = () => {};
  const hold = options.held
    ? new Promise<void>((resolve) => {
        release = resolve;
      })
    : undefined;
  const partAnswers = options.partAnswers ?? [];
  let requests = 0;

  await context.route("**/media/multipart/start", async (route) => {
    await hold;
    await route.fulfill({
      headers: CORS,
      json: {
        success: true,
        data: { mediaAssetId: mediaId, partSize: 1024, totalParts: 1 },
      },
    });
  });
  // A retry asks first which parts storage already has: none, here.
  await context.route(`**/media/${mediaId}/multipart`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          headers: CORS,
          json: {
            success: true,
            data: { partSize: 1024, totalParts: 1, uploadedParts: [] },
          },
        })
      : route.fallback(),
  );
  await context.route(`**/media/${mediaId}/multipart/parts`, (route) =>
    route.fulfill({
      headers: CORS,
      json: {
        success: true,
        data: {
          parts: [
            {
              partNumber: 1,
              url: `http://127.0.0.1:${PORTS.web}/test-video-part`,
            },
          ],
        },
      },
    }),
  );
  await context.route("**/test-video-part", (route) => {
    const answer = partAnswers[requests] ?? 200;
    requests += 1;
    return route.fulfill({
      status: answer,
      body: "",
      headers: {
        "access-control-allow-origin": CORS["access-control-allow-origin"],
      },
    });
  });
  await context.route(`**/media/${mediaId}/multipart/complete`, (route) =>
    route.fulfill({
      headers: CORS,
      json: { success: true, data: { status: "uploaded" } },
    }),
  );

  return { release, partAnswers, partRequests: () => requests };
}
