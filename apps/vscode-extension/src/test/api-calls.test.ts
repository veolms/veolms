import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  editorCoursesSchema,
  editorEmbedCodeResponseSchema,
} from "@veolms/contracts";

import { ApiError, createApi } from "../api.ts";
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

async function setup(respond: (url: string, init: RequestInit) => Response) {
  const tokens = createTokenStore(secrets());
  await tokens.set(A, { token: "tok-a", tokenId: "id-a", userName: "Asha" });
  const calls: { url: string; init: RequestInit }[] = [];
  const notices: string[] = [];
  const signedOut: string[] = [];
  const api = createApi({
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return respond(String(url), init ?? {});
    },
    tokens,
    apiBase: async (site) => `${site}/v1`,
    notify: (m) => notices.push(m),
  });
  api.onSignedOut(({ site }) => signedOut.push(site));
  return { api, tokens, calls, notices, signedOut };
}

// Like the real API: a success is wrapped in { success, statusCode, data }.
const json = (status: number, body: unknown) =>
  new Response(
    JSON.stringify(
      status < 300 ? { success: true, statusCode: status, data: body } : body,
    ),
    {
      status,
      headers: { "content-type": "application/json" },
    },
  );

describe("api errors", () => {
  it("an error answer keeps the API's error code, so a caller can tell one 404 from another", async () => {
    const answer = (code: string) =>
      json(404, {
        success: false,
        statusCode: 404,
        error: { code, message: "no" },
      });
    const { api } = await setup(() => answer("CODING_ASSIGNMENT_NOT_FOUND"));
    await assert.rejects(
      api.post(A, "/x", editorEmbedCodeResponseSchema),
      (e: ApiError) =>
        e.status === 404 && e.code === "CODING_ASSIGNMENT_NOT_FOUND",
    );
    // A body that is not the API's (a proxy's page) has no code.
    const plain = await setup(
      () => new Response("<html>nope</html>", { status: 404 }),
    );
    await assert.rejects(
      plain.api.get(A, "/x", editorEmbedCodeResponseSchema),
      (e: ApiError) => e.status === 404 && e.code === undefined,
    );
  });
});

describe("api.post", () => {
  it("posts with the bearer and checks the answer against the contract", async () => {
    const { api, calls } = await setup(() => json(200, { code: "c1" }));
    const out = await api.post(
      A,
      "/auth/editor/embed-code",
      editorEmbedCodeResponseSchema,
    );
    assert.deepEqual(out, { code: "c1" });
    assert.equal(calls[0]!.url, `${A}/v1/auth/editor/embed-code`);
    assert.equal(calls[0]!.init.method, "POST");
    assert.equal(
      new Headers(calls[0]!.init.headers).get("authorization"),
      "Bearer tok-a",
    );
  });

  it("sends a body as JSON when given one", async () => {
    const { api, calls } = await setup(() => json(200, { code: "c1" }));
    await api.post(
      A,
      "/auth/editor/embed-code",
      editorEmbedCodeResponseSchema,
      { a: 1 },
    );
    assert.equal(calls[0]!.init.body, '{"a":1}');
    assert.equal(
      new Headers(calls[0]!.init.headers).get("content-type"),
      "application/json",
    );
  });

  it("treats a 401 as signed out, once, like every other call", async () => {
    const { api, tokens, notices, signedOut } = await setup(() =>
      json(401, { message: "no" }),
    );
    await assert.rejects(
      api.post(A, "/auth/editor/embed-code", editorEmbedCodeResponseSchema),
      (e) => e instanceof ApiError && e.status === 401,
    );
    assert.equal(await tokens.get(A), undefined);
    assert.deepEqual(notices, [`Signed out of ${A}`]);
    assert.deepEqual(signedOut, [A]);
  });
});

describe("api.stream", () => {
  const sse = () =>
    new Response("event: ready\ndata: {}\n\n", {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });

  it("gives the body of <site>/v1/<path> with the bearer and the caller's signal", async () => {
    const { api, calls } = await setup(sse);
    const controller = new AbortController();
    const body = await api.stream(
      A,
      "/notifications/stream",
      controller.signal,
    );
    assert.equal(await new Response(body).text(), "event: ready\ndata: {}\n\n");
    assert.equal(calls[0]!.url, `${A}/v1/notifications/stream`);
    assert.equal(
      new Headers(calls[0]!.init.headers).get("authorization"),
      "Bearer tok-a",
    );
    assert.equal(
      new Headers(calls[0]!.init.headers).get("accept"),
      "text/event-stream",
    );
    assert.equal(calls[0]!.init.signal, controller.signal);
  });

  it("treats a 401 as signed out and throws ApiError 401", async () => {
    const { api, tokens, notices, signedOut } = await setup(() =>
      json(401, {}),
    );
    await assert.rejects(
      api.stream(A, "/notifications/stream", new AbortController().signal),
      (e) => e instanceof ApiError && e.status === 401,
    );
    assert.equal(await tokens.get(A), undefined);
    assert.deepEqual(notices, [`Signed out of ${A}`]);
    assert.deepEqual(signedOut, [A]);
  });

  it("throws ApiError with the status for another refusal", async () => {
    const { api, tokens } = await setup(() => json(503, {}));
    await assert.rejects(
      api.stream(A, "/notifications/stream", new AbortController().signal),
      (e) => e instanceof ApiError && e.status === 503,
    );
    assert.ok(await tokens.get(A));
  });

  it("throws ApiError 0 when no answer comes", async () => {
    const tokens = createTokenStore(secrets());
    await tokens.set(A, { token: "t", tokenId: "i", userName: "x" });
    const api = createApi({
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
      tokens,
      apiBase: async (site) => `${site}/v1`,
      notify: () => {},
    });
    await assert.rejects(
      api.stream(A, "/notifications/stream", new AbortController().signal),
      (e) => e instanceof ApiError && e.status === 0,
    );
  });

  it("asks for nothing when there is no token", async () => {
    const { api, tokens, calls } = await setup(sse);
    await tokens.delete(A);
    await assert.rejects(
      api.stream(A, "/notifications/stream", new AbortController().signal),
      (e) => e instanceof ApiError && e.status === 401,
    );
    assert.equal(calls.length, 0);
  });
});

describe("every call refuses to follow a redirect", () => {
  it("sets redirect: error on get, post, stream, exchange and sign out", async () => {
    const { api, calls } = await setup((url) =>
      url.endsWith("/notifications/stream")
        ? new Response("", { status: 200 })
        : url.endsWith("/auth/editor/exchange")
          ? json(200, {
              token: "t",
              tokenId: "i",
              user: { id: "u", name: "A" },
            })
          : url.endsWith("/auth/editor/embed-code")
            ? json(200, { code: "c" })
            : url.includes("/auth/editor/tokens/")
              ? json(200, {})
              : json(200, { courses: [] }),
    );
    await api.get(A, "/editor/courses", editorCoursesSchema);
    await api.post(A, "/auth/editor/embed-code", editorEmbedCodeResponseSchema);
    await api.stream(A, "/notifications/stream", new AbortController().signal);
    await api.exchangeCode(A, "code");
    await api.signOut(A);
    assert.equal(calls.length, 5);
    for (const call of calls)
      assert.equal(call.init.redirect, "error", call.url);
  });
});
