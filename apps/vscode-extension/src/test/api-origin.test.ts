import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  editorCoursesSchema,
  editorEmbedCodeResponseSchema,
} from "@veolms/contracts";

import { ApiError, createApi } from "../api.ts";
import { createTokenStore } from "../tokens.ts";

// A deployed site: the website and its API are on different origins.
const SITE = "https://learn.example.com";
const API = "https://api.example.com/v1";
const OTHER = "https://other.example.com";

async function setup(respond: (url: string) => Response) {
  const secret = new Map<string, string>();
  const tokens = createTokenStore({
    get: async (k) => secret.get(k),
    store: async (k, v) => void secret.set(k, v),
    delete: async (k) => void secret.delete(k),
  });
  await tokens.set(SITE, { token: "tok", tokenId: "tid", userName: "Asha" });
  await tokens.set(OTHER, { token: "tok2", tokenId: "tid2", userName: "Asha" });
  const calls: { url: string; init: RequestInit }[] = [];
  const asked: string[] = [];
  const api = createApi({
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return respond(String(url));
    },
    tokens,
    notify: () => {},
    apiBase: async (site) => {
      asked.push(site);
      if (site !== SITE) throw new Error("unknown site");
      return API;
    },
  });
  return { api, calls, asked, tokens };
}

// Like the real API: a success is wrapped in { success, statusCode, data }.
const json = (body: unknown, status = 200) =>
  new Response(
    JSON.stringify(
      status < 300 ? { success: true, statusCode: status, data: body } : body,
    ),
    {
      status,
      headers: { "content-type": "application/json" },
    },
  );

const bearerOf = (init: RequestInit) =>
  new Headers(init.headers).get("authorization");

describe("calls to a site whose API is on another origin", () => {
  it("reads go to the API origin with the bearer, and nothing goes to the site", async () => {
    const { api, calls } = await setup(() => json({ courses: [] }));
    await api.get(SITE, "/editor/courses", editorCoursesSchema);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, `${API}/editor/courses`);
    assert.equal(bearerOf(calls[0]!.init), "Bearer tok");
    assert.equal(calls[0]!.init.redirect, "error");
  });

  it("the embed code request goes to the API origin", async () => {
    const { api, calls } = await setup(() => json({ code: "c1" }));
    await api.post(
      SITE,
      "/auth/editor/embed-code",
      editorEmbedCodeResponseSchema,
    );
    assert.equal(calls[0]!.url, `${API}/auth/editor/embed-code`);
    assert.equal(bearerOf(calls[0]!.init), "Bearer tok");
  });

  it("the live stream goes to the API origin", async () => {
    const { api, calls } = await setup(
      () => new Response("event: ready\ndata: {}\n\n"),
    );
    await api.stream(
      SITE,
      "/notifications/stream",
      new AbortController().signal,
    );
    assert.equal(calls[0]!.url, `${API}/notifications/stream`);
    assert.equal(bearerOf(calls[0]!.init), "Bearer tok");
  });

  it("the sign-in code goes to the API origin, with no bearer", async () => {
    const { api, calls } = await setup(() =>
      json({ token: "t", tokenId: "i", user: { id: "u", name: "Asha" } }),
    );
    await api.exchangeCode(SITE, "the-code");
    assert.equal(calls[0]!.url, `${API}/auth/editor/exchange`);
    assert.equal(bearerOf(calls[0]!.init), null);
  });

  it("signing out goes to the API origin and the token is forgotten", async () => {
    const { api, calls, tokens } = await setup(() => json({ message: "ok" }));
    await api.signOut(SITE);
    assert.equal(calls[0]!.url, `${API}/auth/editor/tokens/tid`);
    assert.equal(calls[0]!.init.method, "DELETE");
    assert.equal(bearerOf(calls[0]!.init), "Bearer tok");
    assert.equal(await tokens.get(SITE), undefined);
  });

  it("no request, with or without the bearer, ever goes to the site's own /v1", async () => {
    const { api, calls } = await setup(() => json({ courses: [], code: "x" }));
    await api.get(SITE, "/editor/courses", editorCoursesSchema);
    await api.post(
      SITE,
      "/auth/editor/embed-code",
      editorEmbedCodeResponseSchema,
    );
    for (const { url } of calls) {
      assert.equal(new URL(url).origin, "https://api.example.com", url);
    }
  });

  it("a site whose API address cannot be found fails as unreachable, with no request and no bearer sent", async () => {
    const { api, calls } = await setup(() => json({}));
    await assert.rejects(
      api.get(OTHER, "/editor/courses", editorCoursesSchema),
      (e) => e instanceof ApiError && e.status === 0,
    );
    assert.equal(calls.length, 0);
  });
});
