import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../lib/errors.ts";
import { resolveAudioHlsDelivery } from "./audio-hls-delivery.ts";

const CDN = "https://cdn.example.test";
const MASTER =
  "protected/transcoded/0b5e1f9a-audio/j-1234/a1/master.m3u8?v=j-1234-1";

function delivery(
  options: {
    cdn?: boolean;
    token?: "signed" | "public" | "unconfigured";
  } = {},
) {
  const tokenKeys: string[] = [];
  return {
    tokenKeys,
    getCdnObjectUrl: (key: string) =>
      options.cdn === false ? null : `${CDN}/${key}`,
    createSegmentToken: (manifestKey: string) => {
      tokenKeys.push(manifestKey);
      if (options.token === "public") return null;
      if (options.token === "unconfigured") {
        throw new AppError(503, "CDN_NOT_CONFIGURED", "Not configured.");
      }
      return { token: "a".repeat(40), expiresAt: 1_900_000_000 };
    },
  };
}

await test("no worker output: the lesson plays its original file", () => {
  assert.equal(resolveAudioHlsDelivery(undefined, delivery()), null);
  assert.equal(resolveAudioHlsDelivery(null, delivery()), null);
  assert.equal(
    resolveAudioHlsDelivery({ master_playlist_path: "" }, delivery()),
    null,
  );
});

await test("a protected worker output is the CDN master with its version and a token", () => {
  const deps = delivery();
  assert.deepEqual(
    resolveAudioHlsDelivery({ master_playlist_path: MASTER }, deps),
    {
      manifestUrl: `${CDN}/protected/transcoded/0b5e1f9a-audio/j-1234/a1/master.m3u8?v=j-1234-1`,
      segmentToken: "a".repeat(40),
      segmentTokenExpiresAt: 1_900_000_000,
    },
  );
  // The token is asked for the manifest itself (scoped to its folder),
  // never with the version query.
  assert.deepEqual(deps.tokenKeys, [
    "protected/transcoded/0b5e1f9a-audio/j-1234/a1/master.m3u8",
  ]);
});

await test("a public worker output needs no token", () => {
  assert.deepEqual(
    resolveAudioHlsDelivery(
      { master_playlist_path: "/public/transcoded/m/j-1/master.m3u8" },
      delivery({ token: "public" }),
    ),
    { manifestUrl: `${CDN}/public/transcoded/m/j-1/master.m3u8` },
  );
});

await test("delivery that cannot give the HLS falls back to the file", () => {
  // No CDN configured.
  assert.equal(
    resolveAudioHlsDelivery(
      { master_playlist_path: MASTER },
      delivery({ cdn: false }),
    ),
    null,
  );
  // A protected folder with no signing secret.
  assert.equal(
    resolveAudioHlsDelivery(
      { master_playlist_path: MASTER },
      delivery({ token: "unconfigured" }),
    ),
    null,
  );
  // Not an HLS master (never written by the worker for audio).
  assert.equal(
    resolveAudioHlsDelivery(
      { master_playlist_path: "protected/transcoded/m/j-1/manifest.mpd" },
      delivery(),
    ),
    null,
  );
});
