import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createDiscovery } from "../discovery.ts";
import { SiteList } from "../sites.ts";

const SITE = "https://learn.example.com";
const API = "https://api.example.com/v1";

function setup(respond: (url: string, init: RequestInit) => Response) {
  const data = new Map<string, unknown>();
  const sites = new SiteList({
    get: <T>(k: string, d: T) => (data.has(k) ? (data.get(k) as T) : d),
    update: async (k, v) => void data.set(k, v),
  });
  const calls: { url: string; init: RequestInit }[] = [];
  const discovery = createDiscovery({
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return respond(String(url), init ?? {});
    },
    sites,
  });
  return { discovery, sites, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("finding a site's API", () => {
  it("reads <site>/editor/site.json, never following a redirect, and keeps the answer", async () => {
    const { discovery, sites, calls } = setup(() => json({ apiBaseUrl: API }));
    assert.equal(await discovery.discover(SITE), API);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, `${SITE}/editor/site.json`);
    assert.equal(calls[0]!.init.redirect, "error");
    assert.equal(calls[0]!.init.headers, undefined, "no bearer, no cookie");
    assert.equal(sites.apiBase(SITE), API);
  });

  it("uses what it kept without asking the site again", async () => {
    const { discovery, calls } = setup(() => json({ apiBaseUrl: API }));
    assert.equal(await discovery.apiBaseOf(SITE), API);
    assert.equal(await discovery.apiBaseOf(SITE), API);
    assert.equal(calls.length, 1);
  });

  it("asks again for a stored site that lacks it", async () => {
    const { discovery, sites, calls } = setup(() => json({ apiBaseUrl: API }));
    await sites.add(SITE);
    assert.equal(sites.apiBase(SITE), undefined);
    assert.equal(await discovery.apiBaseOf(SITE), API);
    assert.equal(calls.length, 1);
  });

  it("accepts an API on the site's own origin", async () => {
    const own = `${SITE}/v1`;
    const { discovery } = setup(() => json({ apiBaseUrl: own }));
    assert.equal(await discovery.discover(SITE), own);
  });

  it("takes a path on the site itself, for a site whose API is served at the same address", async () => {
    const { discovery, sites } = setup(() => json({ apiBaseUrl: "/v1" }));
    assert.equal(await discovery.discover(SITE), `${SITE}/v1`);
    assert.equal(sites.apiBase(SITE), `${SITE}/v1`);
    const nested = setup(() => json({ apiBaseUrl: "/api/v1" }));
    assert.equal(await nested.discovery.discover(SITE), `${SITE}/api/v1`);
  });

  it("refuses a path that is another site, has a query or does not end in /v1", async () => {
    for (const bad of [
      "//evil.example/v1",
      "/\\evil.example/v1",
      "/v1/",
      "/v1?x=1",
      "/v1#x",
      "/a/../v1",
      "/v2",
      "v1",
      "/ v1",
    ]) {
      const { discovery, sites } = setup(() => json({ apiBaseUrl: bad }));
      await assert.rejects(discovery.discover(SITE), /cannot use/, bad);
      assert.equal(sites.apiBase(SITE), undefined, bad);
    }
  });

  it("allows http for localhost and 127.0.0.1 only", async () => {
    for (const ok of ["http://localhost:4000/v1", "http://127.0.0.1:4000/v1"]) {
      const { discovery } = setup(() => json({ apiBaseUrl: ok }));
      assert.equal(await discovery.discover("http://localhost:3000"), ok);
    }
    for (const bad of [
      "http://api.example.com/v1",
      "http://localhost.evil.com/v1",
      "http://127.0.0.1.evil.com/v1",
    ]) {
      const { discovery, sites } = setup(() => json({ apiBaseUrl: bad }));
      await assert.rejects(discovery.discover(SITE), /cannot use/);
      assert.equal(sites.apiBase(SITE), undefined, bad);
    }
  });

  it("refuses a site that does not publish it", async () => {
    for (const status of [404, 500]) {
      const { discovery, sites } = setup(() => json({}, status));
      await assert.rejects(discovery.discover(SITE), /does not publish/);
      assert.equal(sites.apiBase(SITE), undefined);
    }
  });

  it("refuses an answer of the wrong shape", async () => {
    const wrong: unknown[] = [
      {},
      { api: API },
      { apiBaseUrl: 5 },
      { apiBaseUrl: "v1" },
      { apiBaseUrl: "https://api.example.com" },
      { apiBaseUrl: "https://api.example.com/v1/" },
      { apiBaseUrl: "https://api.example.com/v1?x=1" },
      { apiBaseUrl: "https://user:pw@api.example.com/v1" },
      { apiBaseUrl: "javascript:alert(1)//v1" },
      "text",
      null,
    ];
    for (const body of wrong) {
      const { discovery, sites } = setup(() => json(body));
      await assert.rejects(
        discovery.discover(SITE),
        /cannot use/,
        JSON.stringify(body),
      );
      assert.equal(sites.apiBase(SITE), undefined);
    }
  });

  it("refuses an answer that is not JSON", async () => {
    const { discovery } = setup(() => new Response("<html>app shell</html>"));
    await assert.rejects(discovery.discover(SITE), /cannot use/);
  });

  it("says the site cannot be reached when the request fails, as a redirect does", async () => {
    const data = new Map<string, unknown>();
    const sites = new SiteList({
      get: <T>(k: string, d: T) => (data.has(k) ? (data.get(k) as T) : d),
      update: async (k, v) => void data.set(k, v),
    });
    const discovery = createDiscovery({
      fetch: async () => {
        throw new TypeError("redirect mode is set to error");
      },
      sites,
    });
    await assert.rejects(discovery.discover(SITE), /reach/);
    assert.equal(sites.apiBase(SITE), undefined);
  });
});
