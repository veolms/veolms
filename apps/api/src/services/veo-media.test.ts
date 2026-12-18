import assert from "node:assert/strict";
import { test } from "node:test";
import { isVeoMediaConnected } from "./veo-media.ts";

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
