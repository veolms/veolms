import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import type { ServerConfig } from "@veolms/config";
import { createMediaConvertDispatcher } from "@veolms/services/video";
import type { FastifyBaseLogger } from "fastify";

/** A MediaConvert endpoint that keeps each CreateJob body it is sent. */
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

function dispatcher(config: Partial<ServerConfig> = {}) {
  const { port } = server.address() as AddressInfo;
  return createMediaConvertDispatcher({
    logger,
    config: {
      STORAGE_BUCKET: "veolms",
      MEDIACONVERT_ENDPOINT: `http://127.0.0.1:${port}/2017-08-29`,
      MEDIACONVERT_REGION: "ap-south-1",
      MEDIACONVERT_ACCESS_KEY_ID: "vlm_test",
      MEDIACONVERT_SECRET_ACCESS_KEY: "x",
      MEDIACONVERT_WEBHOOK_URL: "https://lms.example.test/hooks/mediaconvert",
      ...config,
    } as ServerConfig,
  });
}

const job = {
  action: "claim" as const,
  jobId: "550e8400-e29b-41d4-a716-446655440000",
  videoId: "550e8400-e29b-41d4-a716-446655440001",
  videoKey: "protected/media/u/v.mp4",
  outputPrefix: "protected/transcoded/v",
};

void test("every transcode job tells Veo Media whether to mark the video, next to the usual metadata", async () => {
  for (const [forensicWatermark, sent] of [
    [true, "true"],
    [false, "false"],
    [undefined, "false"],
  ] as const) {
    bodies.length = 0;
    const result = await dispatcher().dispatch({ ...job, forensicWatermark });
    assert.equal(result?.providerJobId, "1797000000000-abcdef");
    const metadata = bodies[0]?.userMetadata;
    assert.equal(metadata?.["veo:forensicWatermark"], sent);
    assert.equal(metadata?.videoId, job.videoId);
    assert.equal(
      metadata?.webhookUrl,
      "https://lms.example.test/hooks/mediaconvert",
    );
  }
});

void test("a job template job carries it too", async () => {
  bodies.length = 0;
  await dispatcher({ MEDIACONVERT_JOB_TEMPLATE: "LADDER" }).dispatch({
    ...job,
    forensicWatermark: true,
  });
  assert.equal(bodies[0]?.userMetadata?.["veo:forensicWatermark"], "true");
});
