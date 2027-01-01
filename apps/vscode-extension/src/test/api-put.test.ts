import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { z } from "zod";

import { ApiError, createApi, WrongAccountError } from "../api.ts";
import { createTokenStore, type SecretStore } from "../tokens.ts";

const A = "https://a.example.com";

function secrets(): SecretStore {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k),
    store: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
}

async function setup(respond: () => Response) {
  const tokens = createTokenStore(secrets());
  await tokens.set(A, { token: "tok-a", tokenId: "id-a", userName: "Asha" });
  const calls: { url: string; init: RequestInit }[] = [];
  const api = createApi({
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return respond();
    },
    tokens,
    apiBase: async (site) => `${site}/v1`,
    notify: () => undefined,
  });
  return { api, calls };
}

describe("api.put", () => {
  it("sends PUT with the bearer, a JSON body and content-type, and parses { success, data }", async () => {
    const { api, calls } = await setup(
      () =>
        new Response(
          JSON.stringify({ success: true, statusCode: 200, data: { n: 1 } }),
          { status: 200 },
        ),
    );
    const out = await api.put(
      A,
      "/x",
      { files: ["a"] },
      z.object({ n: z.number() }),
    );
    assert.deepEqual(out, { n: 1 });
    const { url, init } = calls[0]!;
    assert.equal(url, `${A}/v1/x`);
    assert.equal(init.method, "PUT");
    const headers = init.headers as Record<string, string>;
    assert.equal(headers.authorization, "Bearer tok-a");
    assert.equal(headers["content-type"], "application/json");
    assert.equal(init.body, JSON.stringify({ files: ["a"] }));
  });

  it("with an account, sends nothing when the site is signed in as someone else", async () => {
    const { api, calls } = await setup(
      () => new Response("{}", { status: 200 }),
    );
    await assert.rejects(
      api.put(A, "/x", {}, z.object({}), "someone-else"),
      (e) => e instanceof WrongAccountError,
    );
    assert.equal(calls.length, 0);
  });

  it("a 429 throws ApiError with status 429", async () => {
    const { api } = await setup(() => new Response("{}", { status: 429 }));
    await assert.rejects(
      api.put(A, "/x", {}, z.object({})),
      (e) => e instanceof ApiError && e.status === 429,
    );
  });
});
