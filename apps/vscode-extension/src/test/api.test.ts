import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorCoursesSchema } from "@veolms/contracts";
import { z } from "zod";

import { ApiError, createApi, wayOut } from "../api.ts";
import { createTokenStore, type SecretStore } from "../tokens.ts";

const A = "https://a.example.com";
const B = "https://b.example.com";
const COURSE = { id: crypto.randomUUID(), title: "Node", slug: "node" };

function secrets(): SecretStore {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k),
    store: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
}

it("wayOut: trying again is only advised when it can help", () => {
  const say = (status: number) => wayOut(new ApiError(status, "x"));
  assert.match(say(0), /connection/);
  assert.match(say(200), /Update the extension/);
  assert.match(say(503), /few minutes/);
  assert.match(say(429), /Wait a minute/);
  assert.match(say(401), /Sign in again/);
  assert.equal(say(403), "Your account cannot open this.");
  assert.equal(say(404), "It is no longer on the website.");
});

// Like the real API: a success is wrapped in { success, statusCode, data }.
function json(status: number, body: unknown) {
  return new Response(
    JSON.stringify(
      status < 300 ? { success: true, statusCode: status, data: body } : body,
    ),
    {
      status,
      headers: { "content-type": "application/json" },
    },
  );
}

async function setup(
  respond: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  const tokens = createTokenStore(secrets());
  await tokens.set(A, { token: "tok-a", tokenId: "id-a", userName: "Asha" });
  await tokens.set(B, { token: "tok-b", tokenId: "id-b", userName: "Asha" });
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

describe("api.get", () => {
  it("sends the bearer to <site>/v1 and checks the answer against the contract", async () => {
    const { api, calls } = await setup(() => json(200, { courses: [COURSE] }));
    const out = await api.get(A, "/editor/courses", editorCoursesSchema);
    assert.deepEqual(out.courses, [COURSE]);
    assert.equal(calls[0]!.url, `${A}/v1/editor/courses`);
    assert.equal(
      new Headers(calls[0]!.init.headers).get("authorization"),
      "Bearer tok-a",
    );
  });

  it("a 401 drops that site's token only, tells the learner once, and does not retry", async () => {
    const { api, tokens, calls, notices, signedOut } = await setup(() =>
      json(401, { message: "no" }),
    );
    await assert.rejects(
      api.get(A, "/editor/courses", editorCoursesSchema),
      (e) => e instanceof ApiError && e.status === 401,
    );
    assert.equal(calls.length, 1);
    assert.equal(await tokens.get(A), undefined);
    assert.equal((await tokens.get(B))?.token, "tok-b");
    assert.deepEqual(notices, [`Signed out of ${A}`]);
    assert.deepEqual(signedOut, [A]);

    // Asking again goes nowhere: no request, no second notice.
    await assert.rejects(
      api.get(A, "/editor/courses", editorCoursesSchema),
      (e) => e instanceof ApiError && e.status === 401,
    );
    assert.equal(calls.length, 1);
    assert.equal(notices.length, 1);
    assert.equal(signedOut.length, 1);
  });

  it("two requests refused at the same time still tell the learner once", async () => {
    const { api, notices, signedOut } = await setup(() => json(401, {}));
    await Promise.allSettled([
      api.get(A, "/editor/courses", editorCoursesSchema),
      api.get(A, "/editor/courses", editorCoursesSchema),
    ]);
    assert.equal(notices.length, 1);
    assert.equal(signedOut.length, 1);
  });

  it("a refusal keeps the server's own message", async () => {
    const message = "The solution opens after 3 attempts, or once you pass.";
    const { api } = await setup(() =>
      json(403, { error: { code: "CODING_SOLUTION_LOCKED", message } }),
    );
    await assert.rejects(
      api.get(A, "/editor/courses/x/outline", editorCoursesSchema),
      (e) =>
        e instanceof ApiError &&
        e.serverMessage === message &&
        e.code === "CODING_SOLUTION_LOCKED" &&
        e.message === `${A} answered 403.`,
    );
  });

  it("a 403 keeps the token", async () => {
    const { api, tokens, notices } = await setup(() => json(403, {}));
    await assert.rejects(
      api.get(A, "/editor/courses/x/outline", editorCoursesSchema),
      (e) => e instanceof ApiError && e.status === 403,
    );
    assert.equal((await tokens.get(A))?.token, "tok-a");
    assert.deepEqual(notices, []);
  });

  it("an answer that breaks the contract is an error, not data", async () => {
    const { api } = await setup(() => json(200, { courses: [{ id: "nope" }] }));
    await assert.rejects(
      api.get(A, "/editor/courses", editorCoursesSchema),
      ApiError,
    );
  });

  it("a field the site added later does not stop an installed extension", async () => {
    const key = { kid: "k1", publicKey: "a".repeat(44) };
    const schema = z.strictObject({ kid: z.string(), publicKey: z.string() });
    const { api } = await setup(() => json(200, { ...key, added: true }));
    assert.deepEqual(
      await api.get(A, "/coding-attempts/sealing-key", schema),
      key,
    );
  });

  it("a bare payload without the success envelope is refused", async () => {
    const { api } = await setup(
      () =>
        new Response(JSON.stringify({ courses: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    await assert.rejects(
      api.get(A, "/editor/courses", editorCoursesSchema),
      (e) => e instanceof ApiError && /does not understand/.test(e.message),
    );
  });

  it("a network failure is an error and keeps the token", async () => {
    const { api, tokens } = await setup(() =>
      Promise.reject(new TypeError("fetch failed")),
    );
    await assert.rejects(
      api.get(A, "/editor/courses", editorCoursesSchema),
      ApiError,
    );
    assert.equal((await tokens.get(A))?.token, "tok-a");
  });
});

describe("api.post as an account", () => {
  const schema = editorCoursesSchema;
  it("sends only when the site is signed in as that account", async () => {
    const { api, tokens, calls } = await setup(() =>
      json(200, { courses: [COURSE] }),
    );
    await tokens.set(A, {
      token: "tok-a",
      tokenId: "id-a",
      userName: "Asha",
      userId: "u1",
    });
    assert.equal(await api.account(A), "u1");
    await api.post(A, "/x", schema, {}, "u1");
    assert.equal(calls.length, 1);
    // Another learner signs in: the first one's call is refused before anything leaves.
    await tokens.set(A, {
      token: "tok-2",
      tokenId: "id-2",
      userName: "Ben",
      userId: "u2",
    });
    await assert.rejects(api.post(A, "/x", schema, {}, "u1"), {
      status: 401,
    });
    assert.equal(calls.length, 1);
    assert.equal(await tokens.get(A).then((t) => t?.token), "tok-2"); // not signed out by this
  });

  it("a token stored before ids were kept is known by name", async () => {
    const { api } = await setup(() => json(200, {}));
    assert.equal(await api.account(A), "name:Asha");
  });
});

describe("api.exchangeCode", () => {
  it("posts the code without a bearer and returns the checked session", async () => {
    const reply = { token: "t", tokenId: "i", user: { id: "u", name: "Asha" } };
    const { api, calls } = await setup(() => json(200, reply));
    const out = await api.exchangeCode(A, "abc");
    assert.equal(out.user.name, "Asha");
    assert.equal(calls[0]!.url, `${A}/v1/auth/editor/exchange`);
    assert.equal(calls[0]!.init.method, "POST");
    assert.equal(calls[0]!.init.body, JSON.stringify({ code: "abc" }));
    assert.equal(
      new Headers(calls[0]!.init.headers).get("authorization"),
      null,
    );
  });

  it("a refused code is an error and signs nobody out", async () => {
    const { api, tokens, notices } = await setup(() => json(401, {}));
    await assert.rejects(
      api.exchangeCode(A, "old"),
      (e) => e instanceof ApiError && e.status === 401,
    );
    assert.equal((await tokens.get(A))?.token, "tok-a");
    assert.deepEqual(notices, []);
  });
});

describe("api.signOut", () => {
  it("revokes the token on the site, then forgets it", async () => {
    const { api, tokens, calls, notices } = await setup(() =>
      json(200, { message: "ok" }),
    );
    await api.signOut(A);
    assert.equal(calls[0]!.url, `${A}/v1/auth/editor/tokens/id-a`);
    assert.equal(calls[0]!.init.method, "DELETE");
    assert.equal(
      new Headers(calls[0]!.init.headers).get("authorization"),
      "Bearer tok-a",
    );
    assert.equal(await tokens.get(A), undefined);
    assert.equal((await tokens.get(B))?.token, "tok-b");
    assert.deepEqual(notices, []);
  });

  it("forgets the token even when the site cannot be reached", async () => {
    const { api, tokens } = await setup(() =>
      Promise.reject(new TypeError("offline")),
    );
    await api.signOut(A);
    assert.equal(await tokens.get(A), undefined);
  });
});

describe("a request that never answers", () => {
  // VS Code's own fetch can hang and ignore its signal (seen 2026-12-17 in an
  // editor whose network layer was stuck): the extension must still give up.
  it("fails when its signal aborts, even if fetch ignores the signal", async () => {
    const { api } = await setup(() => new Promise<Response>(() => {}));
    const connection = new AbortController();
    const opening = api.stream(A, "/notifications/stream", connection.signal);
    connection.abort();
    await assert.rejects(
      opening,
      (error: unknown) => error instanceof ApiError && error.status === 0,
    );
  });
});
