/**
 * Answers a lesson video's multipart upload from the test, so a journey can
 * hold it, make a part fail, and let it go on. Storage and transcoding are
 * outside VeoLMS: the real API saves the lesson, only the transfer is
 * answered here, with an asset that is already queued (the same stand-in
 * 07-phased-video.spec.ts uses).
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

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

/** A video of four 1 KB parts, for journeys that watch the bar move. */
export const FOUR_PART_VIDEO_FILE = {
  name: "four-parts.mp4",
  mimeType: "video/mp4",
  buffer: Buffer.alloc(4096),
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
  options: {
    held?: boolean;
    partAnswers?: number[];
    /** The video has this many 1 KB parts (the default is one). */
    parts?: number;
    /**
     * Storage answers this part late: its own answers in turn, 200 after. A
     * real little server takes the part, so the browser reports the bytes it
     * has sent before the answer comes (a stand-in route cannot show that).
     */
    slowPart?: { part: number; answers: number[]; delayMs: number };
  } = {},
): Promise<VideoUploadStub> {
  let release: () => void = () => {};
  const hold = options.held
    ? new Promise<void>((resolve) => {
        release = resolve;
      })
    : undefined;
  const partAnswers = options.partAnswers ?? [];
  const totalParts = options.parts ?? 1;
  const accepted = new Set<number>();
  let slowRequests = 0;
  let requests = 0;

  const slow = options.slowPart;
  let slowPort = 0;
  if (slow) {
    const server = createServer((request, response) => {
      const headers = {
        "access-control-allow-origin": CORS["access-control-allow-origin"],
        "access-control-allow-methods": "PUT",
        "access-control-allow-headers": "*",
      };
      if (request.method === "OPTIONS") {
        response.writeHead(204, headers).end();
        return;
      }
      request.resume();
      request.on("end", () => {
        const answer = slow.answers[slowRequests++] ?? 200;
        setTimeout(
          () => {
            if (answer === 200) accepted.add(slow.part);
            response.writeHead(answer, headers).end();
          },
          answer === 200 ? 0 : slow.delayMs,
        );
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    slowPort = (server.address() as AddressInfo).port;
    context.on("close", () => server.close());
  }

  await context.route("**/media/multipart/start", async (route) => {
    await hold;
    await route.fulfill({
      headers: CORS,
      json: {
        success: true,
        data: { mediaAssetId: mediaId, partSize: 1024, totalParts },
      },
    });
  });
  // A retry asks first which parts storage already has.
  await context.route(`**/media/${mediaId}/multipart`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          headers: CORS,
          json: {
            success: true,
            data: {
              partSize: 1024,
              totalParts,
              uploadedParts: [...accepted].map((partNumber) => ({
                partNumber,
                size: 1024,
              })),
            },
          },
        })
      : route.fallback(),
  );
  await context.route(`**/media/${mediaId}/multipart/parts`, (route) => {
    const asked: number[] = route.request().postDataJSON().partNumbers;
    return route.fulfill({
      headers: CORS,
      json: {
        success: true,
        data: {
          parts: asked.map((partNumber) => ({
            partNumber,
            url:
              slow?.part === partNumber
                ? `http://127.0.0.1:${slowPort}/test-video-part?part=${partNumber}`
                : `http://127.0.0.1:${PORTS.web}/test-video-part?part=${partNumber}`,
          })),
        },
      },
    });
  });
  await context.route("**/test-video-part**", async (route) => {
    // The slow part goes to the real server, not to this stand-in.
    if (new URL(route.request().url()).port === String(slowPort)) {
      return route.continue();
    }
    const part = Number(
      new URL(route.request().url()).searchParams.get("part"),
    );
    const answer = partAnswers[requests] ?? 200;
    requests += 1;
    if (answer === 200) accepted.add(part);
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
