import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import type { ServerConfig } from "@veolms/config";
import { createMediaConvertDispatcher } from "@veolms/services/video";
import type { FastifyBaseLogger } from "fastify";
import { createMediaService } from "./media.service.ts";

const SHARED = "shared-webhook-secret";
const JOB = "550E8400-e29b-41d4-a716-446655440000";
const VIDEO = "550e8400-E29B-41d4-a716-446655440001";
const OTHER = "550e8400-e29b-41d4-a716-446655440009";

// The exact strings the cloud already verifies.
const derived = (label: string) =>
  createHmac("sha256", SHARED).update(label).digest("hex");
const jobSecret = derived(`veolms-transcode-webhook:v1:${JOB.toLowerCase()}`);
const thumbnailSecret = derived(
  `veolms-chapter-thumbnails-webhook:v1:${VIDEO.toLowerCase()}`,
);

const bodies: Array<{ userMetadata?: Record<string, string> }> = [];
const server = http.createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk: Buffer) => (raw += chunk.toString()));
  request.on("end", () => {
    bodies.push(JSON.parse(raw) as (typeof bodies)[number]);
    response.statusCode = 201;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ job: { id: "1797000000000-abcdef" } }));
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
after(() => server.close());

const logger = {
  info() {},
  warn() {},
  error() {},
} as unknown as FastifyBaseLogger;

async function metadataFor(payload: Record<string, unknown>) {
  const { port } = server.address() as AddressInfo;
  bodies.length = 0;
  await createMediaConvertDispatcher({
    logger,
    config: {
      STORAGE_BUCKET: "veolms",
      MEDIACONVERT_ENDPOINT: `http://127.0.0.1:${port}/2017-08-29`,
      MEDIACONVERT_REGION: "ap-south-1",
      MEDIACONVERT_ACCESS_KEY_ID: "vlm_test",
      MEDIACONVERT_SECRET_ACCESS_KEY: "x",
      MEDIACONVERT_WEBHOOK_URL: "https://lms.example.test/hooks/mediaconvert",
      MEDIACONVERT_WEBHOOK_SECRET: SHARED,
    } as ServerConfig,
  }).dispatch({
    action: "claim",
    videoId: VIDEO,
    videoKey: "protected/media/u/v.mp4",
    outputPrefix: "protected/transcoded/v",
    ...payload,
  });
  assert.equal(JSON.stringify(bodies).includes(SHARED), false);
  return bodies[0]?.userMetadata;
}

void test("a job carries its own secret, never the shared one", async () => {
  assert.equal((await metadataFor({ jobId: JOB }))?.webhookSecret, jobSecret);
  const capture = await metadataFor({
    chapterThumbnails: { times: [1], destinationPrefix: "protected/t/" },
  });
  assert.equal(capture?.webhookSecret, thumbnailSecret);
  assert.equal((await metadataFor({}))?.webhookSecret, undefined);
});

/** Answers every read with one cancelled job, so an accepted call writes nothing. */
function deliver(secret: string, body: Record<string, unknown>) {
  const query = {
    select: () => query,
    where: () => query,
    orderBy: () => query,
    limit: () => query,
    executeTakeFirst: async () => ({
      id: JOB.toLowerCase(),
      video_id: VIDEO.toLowerCase(),
      status: "cancelled",
    }),
  };
  const service = createMediaService({
    database: { selectFrom: () => query } as never,
    services: { config: { MEDIACONVERT_WEBHOOK_SECRET: SHARED } } as never,
  });
  const rawBody = JSON.stringify(body);
  return service.handleMediaConvertWebhook({
    headers: {
      "x-fleet-signature": `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`,
    },
    rawBody,
    body: body as never,
  });
}

const transcode = (metadata: object = {}, extra: object = {}) => ({
  detail: {
    status: "COMPLETE",
    userMetadata: { jobId: JOB, videoId: VIDEO, ...metadata },
    ...extra,
  },
});
const thumbnails = (metadata: object = {}, extra: object = {}) => ({
  status: "ERROR",
  userMetadata: {
    jobKind: "chapter-thumbnails",
    videoId: VIDEO,
    ...metadata,
  },
  ...extra,
});
const refused = { statusCode: 401, message: "Webhook authentication failed." };

void test("a callback signed with its own job's secret or the shared one is accepted", async () => {
  for (const secret of [jobSecret, SHARED])
    assert.equal((await deliver(secret, transcode())).success, true);
  for (const secret of [thumbnailSecret, SHARED])
    assert.equal((await deliver(secret, thumbnails())).success, true);
});

void test("one job's secret cannot speak for another job, video or kind", async () => {
  for (const [secret, body] of [
    [jobSecret, transcode({ jobId: OTHER })],
    [jobSecret, transcode({ jobId: undefined }, { jobId: JOB })],
    [jobSecret, transcode({ videoId: OTHER })],
    [jobSecret, transcode({}, { videoId: OTHER })],
    [jobSecret, { ...transcode(), videoId: OTHER }],
    [jobSecret, { ...transcode(), userMetadata: { videoId: OTHER } }],
    [jobSecret, thumbnails({ jobId: JOB })],
    [thumbnailSecret, transcode()],
    [thumbnailSecret, thumbnails({ videoId: OTHER })],
    [thumbnailSecret, thumbnails({}, { videoId: OTHER })],
  ] as const)
    await assert.rejects(deliver(secret, body), refused, JSON.stringify(body));
});
