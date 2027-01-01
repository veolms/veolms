import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  isVeoMediaConnected,
  parseVeoMediaPlayback,
  signVeoMediaPlaybackToken,
  veoMediaVideoFolder,
  verifyVeoMediaWebhook,
} from "./veo-media.ts";

function stubFetch(answer: () => Response | Promise<Response>) {
  const urls: string[] = [];
  const fetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return await answer();
  }) as typeof globalThis.fetch;
  return { fetch, urls };
}

const veoMedia = () => Response.json({ ok: true, service: "veo-media" });
const config = (endpoint: string) => ({
  VIDEO_DISPATCH_STRATEGY: "mediaconvert" as const,
  MEDIACONVERT_ENDPOINT: endpoint,
});

await test("an endpoint that says it is Veo Media is connected, asked at /healthz without the API version", async () => {
  const stub = stubFetch(veoMedia);
  const connected = await isVeoMediaConnected(
    config("https://media-a.test/2017-08-29/"),
    { fetch: stub.fetch },
  );
  assert.equal(connected, true);
  assert.deepEqual(stub.urls, ["https://media-a.test/healthz"]);
});

await test("a yes is kept 5 minutes, then asked again", async () => {
  let clock = 1_000;
  const stub = stubFetch(veoMedia);
  const ask = () =>
    isVeoMediaConnected(config("https://media-b.test"), {
      fetch: stub.fetch,
      now: () => clock,
    });
  assert.equal(await ask(), true);
  clock += 4 * 60_000;
  assert.equal(await ask(), true);
  assert.equal(stub.urls.length, 1);
  clock += 2 * 60_000;
  await ask();
  assert.equal(stub.urls.length, 2);
});

await test("a no is kept 30 seconds", async () => {
  let clock = 1_000;
  const stub = stubFetch(() => Response.json({ ok: true }));
  const ask = () =>
    isVeoMediaConnected(config("https://media-c.test"), {
      fetch: stub.fetch,
      now: () => clock,
    });
  assert.equal(await ask(), false);
  clock += 20_000;
  await ask();
  assert.equal(stub.urls.length, 1);
  clock += 20_000;
  await ask();
  assert.equal(stub.urls.length, 2);
});

await test("an encoder that errors, refuses or sends no JSON is not connected, and nothing throws", async () => {
  const answers: Array<() => Response | Promise<Response>> = [
    () => new Response("down", { status: 503 }),
    () => new Response("<html>", { status: 200 }),
    () => Promise.reject(new TypeError("fetch failed")),
  ];
  for (const [index, answer] of answers.entries()) {
    const stub = stubFetch(answer);
    assert.equal(
      await isVeoMediaConnected(config(`https://media-d${index}.test`), {
        fetch: stub.fetch,
      }),
      false,
    );
  }
});

await test("without the MediaConvert strategy or an endpoint, nothing is asked", async () => {
  const stub = stubFetch(veoMedia);
  assert.equal(
    await isVeoMediaConnected(
      {
        VIDEO_DISPATCH_STRATEGY: "fleet",
        MEDIACONVERT_ENDPOINT: "https://media-e.test",
      },
      { fetch: stub.fetch },
    ),
    false,
  );
  assert.equal(
    await isVeoMediaConnected(
      { VIDEO_DISPATCH_STRATEGY: "inbuilt", MEDIACONVERT_ENDPOINT: undefined },
      { fetch: stub.fetch },
    ),
    false,
  );
  assert.equal(stub.urls.length, 0);
});

/** As Veo Media signs: t=<seconds>,v1=<hex HMAC of "<t>.<body>">. */
function sign(secret: string, body: string, t: number) {
  const mac = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${mac}`;
}

await test("a Veo Media webhook signed with the secret over the exact body is accepted", () => {
  const body = '{"type":"video.ready","data":{"video":{"id":"vid_1"}}}';
  const now = 1_800_000_000;
  assert.equal(
    verifyVeoMediaWebhook("whsec", body, sign("whsec", body, now - 60), now),
    true,
  );
});

await test("a tampered body, another secret or a broken header is refused", () => {
  const body = '{"type":"video.ready","data":{"video":{"id":"vid_1"}}}';
  const now = 1_800_000_000;
  const header = sign("whsec", body, now);
  assert.equal(
    verifyVeoMediaWebhook("whsec", body.replace("vid_1", "vid_2"), header, now),
    false,
  );
  assert.equal(verifyVeoMediaWebhook("other", body, header, now), false);
  assert.equal(verifyVeoMediaWebhook("whsec", body, "v1=abc", now), false);
  assert.equal(
    verifyVeoMediaWebhook("whsec", body, `t=${now},v1=zz`, now),
    false,
  );
});

await test("a signature more than 5 minutes off is refused (a replay)", () => {
  const body = "{}";
  const now = 1_800_000_000;
  assert.equal(
    verifyVeoMediaWebhook("whsec", body, sign("whsec", body, now - 301), now),
    false,
  );
  assert.equal(
    verifyVeoMediaWebhook("whsec", body, sign("whsec", body, now + 301), now),
    false,
  );
});

await test("direct Veo Media counts as connected without asking anything", async () => {
  const stub = stubFetch(veoMedia);
  assert.equal(
    await isVeoMediaConnected(
      {
        VIDEO_DISPATCH_STRATEGY: "fleet",
        MEDIACONVERT_ENDPOINT: undefined,
        VEO_MEDIA_API_URL: "https://media-api.test",
        VEO_MEDIA_API_KEY: "key",
      },
      { fetch: stub.fetch },
    ),
    true,
  );
  assert.equal(stub.urls.length, 0);
});

// Made by Veo Media's own signPlaybackToken (media-core playback.ts) with
// these inputs; a change on either side breaks playback.
const VECTOR_FOLDER = "o/org_abc123/v/vid_xyz789/";
const VECTOR_TOKEN =
  "pk_test1.1800000000.by9vcmdfYWJjMTIzL3YvdmlkX3h5ejc4OS8.41aa74a05dd0b8c9b322719e1b7a59c736e08dff5f22c01af344b45b55cc3025";
const VECTOR_VIEWER_TOKEN =
  "pk_test1.1800000000.by9vcmdfYWJjMTIzL3YvdmlkX3h5ejc4OS8.NTUwZTg0MDAtZTI5Yi00MWQ0LWE3MTYtNDQ2NjU1NDQwMDAw.a21ab66735c0d1bf0b68b93cca66abcb54e5891690b5c2d129aebed9e3f66e33";

void test("playback tokens are signed exactly as Veo Media signs them", () => {
  assert.equal(veoMediaVideoFolder("org_abc123", "vid_xyz789"), VECTOR_FOLDER);
  assert.equal(
    signVeoMediaPlaybackToken(
      "pk_test1",
      "secret-for-tests",
      VECTOR_FOLDER,
      1800000000,
    ),
    VECTOR_TOKEN,
  );
  assert.equal(
    signVeoMediaPlaybackToken(
      "pk_test1",
      "secret-for-tests",
      VECTOR_FOLDER,
      1800000000,
      "550e8400-e29b-41d4-a716-446655440000",
    ),
    VECTOR_VIEWER_TOKEN,
  );
  assert.throws(() =>
    signVeoMediaPlaybackToken("k", "s", VECTOR_FOLDER, 1, "x".repeat(129)),
  );
});

void test("a playback answer gives its token, folder, revision and manifests", () => {
  assert.deepEqual(
    parseVeoMediaPlayback({
      hls: `https://d.test/t/${VECTOR_VIEWER_TOKEN}/r3/master.a.m3u8`,
      dash: `https://d.test/t/${VECTOR_VIEWER_TOKEN}/r3/manifest-oa.a.mpd`,
      final: false,
    }),
    {
      token: VECTOR_VIEWER_TOKEN,
      playback: {
        folder: VECTOR_FOLDER,
        revision: 3,
        hls: "master.a.m3u8",
        dash: "manifest-oa.a.mpd",
        final: false,
      },
    },
  );
  assert.equal(
    parseVeoMediaPlayback({ hls: "https://d.test/x.m3u8", dash: "" }),
    null,
  );
});
