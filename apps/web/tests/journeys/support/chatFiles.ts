/**
 * Chat files in browser tests, kept for real: the browser's upload goes to
 * the test server's stand-in storage with its bytes (the API's own check
 * then compares what actually arrived), and reading a file back, through
 * the API's short-lived link or a CDN link, answers those same bytes.
 * So a test can send a voice message and play it, as two people would.
 */
import type { BrowserContext, Page, Route } from "@playwright/test";

import { CONTROL_URL, PORTS, WEB_URL } from "./ports";

const STORAGE = "http://127.0.0.1:9";
const BUCKET_PREFIX = "/veolms-flow-test/";
export const API = `http://127.0.0.1:${PORTS.api}/v1`;

const CORS = {
  "access-control-allow-origin": WEB_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET, PUT, HEAD, OPTIONS",
  "access-control-allow-headers": "*",
};

export interface ChatFileStore {
  /** Uploads wait (never answered) while this is on: a tab closed mid-upload. */
  holdUploads: boolean;
  /** Preview uploads are refused: the chat should fall back to the icon. */
  failPreviewUploads: boolean;
  /** How many uploads reached storage. */
  uploads: number;
  /** The addresses of files read back (downloads of sent files). */
  readUrls: string[];
  /** The small pictures the bubbles asked for (the API sends their bytes). */
  previewReads: string[];
}

async function serveStored(route: Route, key: string) {
  const response = await fetch(
    `${CONTROL_URL}/storage/objects?key=${encodeURIComponent(key)}`,
  );
  const { base64, contentType } = (await response.json()) as {
    base64: string | null;
    contentType: string | null;
  };
  if (!base64) {
    await route.fulfill({ status: 404, headers: CORS, body: "" });
    return;
  }
  await route.fulfill({
    status: 200,
    headers: { ...CORS, "content-type": contentType ?? "" },
    body: Buffer.from(base64, "base64"),
  });
}

/** Chat uploads and reads in this browser go to the test server's storage. */
export async function keepChatFiles(
  context: BrowserContext,
): Promise<ChatFileStore> {
  const store: ChatFileStore = {
    holdUploads: false,
    failPreviewUploads: false,
    uploads: 0,
    readUrls: [],
    previewReads: [],
  };
  await context.route(`${STORAGE}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: CORS });
      return;
    }
    if (request.method() === "PUT") {
      if (store.holdUploads) return; // never answered
      if (store.failPreviewUploads && request.url().includes("-preview.")) {
        await route.fulfill({ status: 500, headers: CORS });
        return;
      }
      const received = await fetch(`${CONTROL_URL}/storage/uploads`, {
        method: "POST",
        body: JSON.stringify({
          url: request.url(),
          base64: (request.postDataBuffer() ?? Buffer.alloc(0)).toString(
            "base64",
          ),
        }),
      });
      if (received.ok) store.uploads += 1;
      await route.fulfill({ status: received.ok ? 200 : 500, headers: CORS });
      return;
    }
    if (request.method() === "GET") {
      store.readUrls.push(request.url());
    }
    const path = new URL(request.url()).pathname;
    await serveStored(
      route,
      decodeURIComponent(
        path.startsWith(BUCKET_PREFIX)
          ? path.slice(BUCKET_PREFIX.length)
          : path.slice(1),
      ),
    );
  });
  // Chat photos, videos and voice messages also load straight from the CDN.
  await context.route(
    `http://127.0.0.1:${PORTS.cdn}/protected/chat/**`,
    async (route) => {
      store.readUrls.push(route.request().url());
      await serveStored(
        route,
        decodeURIComponent(new URL(route.request().url()).pathname.slice(1)),
      );
    },
  );
  // A bubble picture is a link on the API that points at storage. Chrome
  // refuses to follow a redirect to port 9 (an unsafe port), so the test
  // reads what the API points at and answers with those bytes: the browser
  // shows the small picture, and a read of the whole file would still fail.
  await context.route(`${API}/chat/uploads/*/preview`, async (route) => {
    store.previewReads.push(route.request().url());
    const answer = await route.fetch({ maxRedirects: 0 });
    const location = answer.headers()["location"];
    if (answer.status() !== 302 || !location) {
      await route.fulfill({ response: answer });
      return;
    }
    const key = decodeURIComponent(new URL(location).pathname).slice(
      BUCKET_PREFIX.length,
    );
    if (!key.includes("-preview.")) {
      await route.fulfill({ status: 500, headers: CORS, body: "" });
      return;
    }
    const stored = await fetch(
      `${CONTROL_URL}/storage/objects?key=${encodeURIComponent(key)}`,
    );
    const { base64, contentType } = (await stored.json()) as {
      base64: string | null;
      contentType: string | null;
    };
    if (!base64) {
      await route.fulfill({ status: 404, headers: CORS, body: "" });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { ...CORS, "content-type": contentType ?? "" },
      body: Buffer.from(base64, "base64"),
    });
  });
  return store;
}

export interface SentAttachment {
  id: string;
  kind: string;
  mimeType: string;
  durationMs: number | null;
  /** The bubble picture's address, when the upload has one. */
  previewUrl?: string;
}

export interface SentMessage {
  seq: number;
  clientId?: string | null;
  body: string;
  forwarded?: boolean;
  attachments: SentAttachment[];
}

/** The chat's messages, as the server has them (newest last). */
export async function serverMessages(
  page: Page,
  roomId: string,
): Promise<SentMessage[]> {
  const response = await page.request.get(
    `${API}/chat/rooms/${roomId}/messages`,
  );
  const text = await response.text();
  if (!response.ok()) throw new Error(text);
  return (JSON.parse(text) as { data: { messages: SentMessage[] } }).data
    .messages;
}

/** The voice messages in the chat, as the server has them. */
export async function serverVoiceMessages(page: Page, roomId: string) {
  return (await serverMessages(page, roomId)).filter((message) =>
    message.attachments.some((file) => file.kind === "audio"),
  );
}

/**
 * How long a sent file plays, as the browser decodes it from storage
 * (through the API's link, as the app reads a file). Throws when it can't
 * be decoded: nobody could play it.
 */
export function decodedSeconds(page: Page, uploadId: string): Promise<number> {
  return page.evaluate(
    async ({ api, id }) => {
      const answer = await fetch(`${api}/chat/uploads/${id}?link=1`, {
        credentials: "include",
      });
      const { data } = (await answer.json()) as { data: { url: string } };
      const bytes = await (await fetch(data.url)).arrayBuffer();
      const audio = await new OfflineAudioContext(1, 44_100, 44_100)
        .decodeAudioData(bytes)
        .catch((error: unknown) => {
          throw new Error(`Can't be played: ${String(error)}`);
        });
      return audio.duration;
    },
    { api: API, id: uploadId },
  );
}

/** Microphone tracks the page asked for that are still on. */
export function microphonesOn(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (
        (window as unknown as { __microphones?: MediaStream[] })
          .__microphones ?? []
      )
        .flatMap((stream) => stream.getTracks())
        .filter((track) => track.readyState === "live").length,
  );
}

/**
 * Chrome's own test microphone (a steady beep), allowed without asking,
 * and every stream the page opens noted, to see that it is let go.
 */
export const FAKE_MICROPHONE = {
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  },
  permissions: ["microphone"],
};

/**
 * `handOverMs`: how long the browser takes to hand over the microphone, as
 * on a slow phone or while it asks for permission.
 */
export async function noteMicrophones(
  context: BrowserContext,
  { handOverMs = 0 }: { handOverMs?: number } = {},
) {
  await context.addInitScript((delay) => {
    const devices = navigator.mediaDevices;
    if (!devices?.getUserMedia) return;
    const original = devices.getUserMedia.bind(devices);
    const streams: MediaStream[] = [];
    (window as unknown as { __microphones: MediaStream[] }).__microphones =
      streams;
    devices.getUserMedia = async (constraints) => {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      const stream = await original(constraints);
      streams.push(stream);
      return stream;
    };
  }, handOverMs);
}
