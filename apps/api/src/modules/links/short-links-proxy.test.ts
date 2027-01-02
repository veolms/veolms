import assert from "node:assert/strict";
import { test } from "node:test";

// The website Worker's script. Its test lives here: apps/web has no unit tests.
// @ts-expect-error a plain Worker script, with no types
import { handleShortLink } from "../../../../web/cloudflare/short-links.js";

void test("a rewrite link's files come from its destination's host and no other", async () => {
  const fetched: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/links/resolve")) {
      return Response.json({
        link: { id: "1", mode: "rewrite", destination: "https://dest.example" },
      });
    }
    fetched.push(url);
    return new Response("a{}", { headers: { "content-type": "text/css" } });
  }) as typeof fetch;

  try {
    const env = {
      LINKS_API_URL: "https://api.example/v1",
      ASSETS: { fetch: async () => Response.json({ segments: [] }) },
    };
    const get = (path: string) =>
      handleShortLink(new Request(`https://site.example${path}`), env);

    const elsewhere = await get("/promo/~//other.example/x");
    assert.deepEqual(fetched, []);
    assert.equal(elsewhere.status, 502);

    assert.equal((await get("/promo/~/file.css")).status, 200);
    assert.deepEqual(fetched, ["https://dest.example/file.css"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
