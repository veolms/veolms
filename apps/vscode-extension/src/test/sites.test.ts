import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SiteList, normaliseSite } from "../sites.ts";

describe("normaliseSite", () => {
  it("keeps only the origin: trailing slash, path, query and hash go", () => {
    assert.equal(
      normaliseSite("https://learn.example.com/"),
      "https://learn.example.com",
    );
    assert.equal(
      normaliseSite("https://learn.example.com/courses/1?x=2#top"),
      "https://learn.example.com",
    );
  });

  it("lowercases the host", () => {
    assert.equal(
      normaliseSite("HTTPS://Learn.Example.COM"),
      "https://learn.example.com",
    );
  });

  it("assumes https when no scheme is typed", () => {
    assert.equal(
      normaliseSite("learn.example.com"),
      "https://learn.example.com",
    );
  });

  it("keeps a port and drops the default one", () => {
    assert.equal(
      normaliseSite("https://learn.example.com:8443/x"),
      "https://learn.example.com:8443",
    );
    assert.equal(
      normaliseSite("https://learn.example.com:443"),
      "https://learn.example.com",
    );
  });

  it("rejects http except for localhost and 127.0.0.1", () => {
    assert.throws(() => normaliseSite("http://learn.example.com"), /https/i);
    assert.equal(
      normaliseSite("http://localhost:5173/"),
      "http://localhost:5173",
    );
    assert.equal(
      normaliseSite("http://127.0.0.1:3000"),
      "http://127.0.0.1:3000",
    );
    assert.equal(normaliseSite("http://LOCALHOST"), "http://localhost");
  });

  it("does not let a look-alike host pass as localhost", () => {
    assert.throws(() => normaliseSite("http://localhost.evil.com"));
    assert.throws(() => normaliseSite("http://127.0.0.1.evil.com"));
  });

  it("rejects other schemes and garbage", () => {
    for (const bad of [
      "",
      "   ",
      "ftp://example.com",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://",
      "not a url",
      "http://",
    ]) {
      assert.throws(() => normaliseSite(bad), Error, JSON.stringify(bad));
    }
  });
});

function memento() {
  const data = new Map<string, unknown>();
  return {
    get: <T>(key: string, fallback: T) =>
      data.has(key) ? (data.get(key) as T) : fallback,
    update: async (key: string, value: unknown) => void data.set(key, value),
  };
}

describe("SiteList", () => {
  it("adds a site once and makes the first one active", async () => {
    const sites = new SiteList(memento());
    assert.equal(sites.active(), undefined);
    await sites.add("https://a.example.com");
    await sites.add("https://a.example.com");
    await sites.add("https://b.example.com");
    assert.deepEqual(sites.list(), [
      "https://a.example.com",
      "https://b.example.com",
    ]);
    assert.equal(sites.active(), "https://a.example.com");
  });

  it("switches the active site, and only to a known one", async () => {
    const sites = new SiteList(memento());
    await sites.add("https://a.example.com");
    await sites.add("https://b.example.com");
    await sites.setActive("https://b.example.com");
    assert.equal(sites.active(), "https://b.example.com");
    await assert.rejects(sites.setActive("https://c.example.com"));
  });
});

describe("a switch to another site", () => {
  it("is told once, and only when the active site really changes", async () => {
    const sites = new SiteList(memento());
    let switched = 0;
    sites.onSwitch = () => switched++;
    await sites.add("https://a.example.com");
    await sites.setActive("https://a.example.com");
    assert.equal(switched, 0);
    await sites.add("https://b.example.com");
    await sites.setActive("https://b.example.com");
    await sites.setActive("https://b.example.com");
    assert.equal(switched, 1);
    await assert.rejects(sites.setActive("https://c.example.com"));
    assert.equal(switched, 1);
  });
});

describe("SiteList with a fixed site", () => {
  const PRO = "https://procodrr.com";

  it("lists and activates only the fixed site", () => {
    const sites = new SiteList(memento(), PRO);
    assert.deepEqual(sites.list(), [PRO]);
    assert.equal(sites.active(), PRO);
  });

  it("refuses any other site and accepts the fixed one", async () => {
    const sites = new SiteList(memento(), PRO);
    await assert.rejects(
      sites.add("https://www.procodrr.com"),
      /opens procodrr\.com only/,
    );
    await assert.rejects(
      sites.setActive("https://www.procodrr.com"),
      /opens procodrr\.com only/,
    );
    await sites.add(PRO);
    await sites.setActive(PRO);
  });

  it("still remembers where the API is", async () => {
    const sites = new SiteList(memento(), PRO);
    await sites.setApiBase(PRO, "https://api.procodrr.com");
    assert.equal(sites.apiBase(PRO), "https://api.procodrr.com");
  });
});
