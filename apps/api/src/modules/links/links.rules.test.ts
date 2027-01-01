import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeShortLinkPath } from "@veolms/contracts";
import { getAppPathSegments, getCoreRoutes } from "@veolms/web-core";

import {
  checkDestination,
  checkPageDestination,
  isPageDestination,
  collectOwnHosts,
  findStaticClash,
  isPreviewAgent,
  randomShortPath,
  suggestAlternatives,
  visitLocation,
} from "./links.rules.ts";

const appSegments = new Set(getAppPathSegments(getCoreRoutes()));
const ownHosts = collectOwnHosts([
  "https://procodrr.com",
  "https://api.procodrr.com/v1/links/resolve",
]);

void describe("short link paths", () => {
  void it("normalises case, slashes and spaces", () => {
    assert.equal(normalizeShortLinkPath(" Node.JS/ "), "/node.js");
    assert.equal(normalizeShortLinkPath("/yt/Node"), "/yt/node");
    assert.equal(normalizeShortLinkPath("ts"), "/ts");
  });

  void it("refuses what cannot be a path", () => {
    for (const value of [
      "",
      "/",
      "/-x",
      "/a b",
      "/a/b/c/d",
      "/é",
      "/a//b",
      "/../x",
    ]) {
      assert.equal(normalizeShortLinkPath(value), null, value);
    }
  });

  void it("refuses the app's own pages, read from the route tree", () => {
    for (const path of [
      "/courses",
      "/Settings",
      "/learn/x",
      "/chat",
      "/login",
      "/quizzes",
    ]) {
      assert.equal(findStaticClash(path, appSegments)?.kind, "app", path);
    }
  });

  void it("refuses reserved prefixes", () => {
    for (const path of [
      "/api",
      "/v1/x",
      "/assets",
      "/cdn",
      "/_s",
      "/__spa-fallback.html",
      "/robots.txt",
    ]) {
      const clash = findStaticClash(path, appSegments);
      assert.ok(clash && clash.kind !== "app", path);
    }
  });

  void it("accepts a free path", () => {
    assert.equal(findStaticClash("/node.js", appSegments), null);
    assert.equal(findStaticClash("/yt/node", appSegments), null);
  });

  void it("suggests nearby paths, dropping an app page's prefix", () => {
    assert.deepEqual(suggestAlternatives("/nodejs").slice(0, 3), [
      "/nodejs",
      "/nodejs-2",
      "/nodejs-3",
    ]);
    assert.ok(suggestAlternatives("/courses/react").includes("/react"));
    assert.match(randomShortPath(), /^\/[a-z2-9]{6}$/u);
  });
});

void describe("short link destinations", () => {
  void it("accepts another site's https address", () => {
    assert.equal(
      checkDestination("https://procoder.netlify.app/node.js", ownHosts),
      null,
    );
  });

  void it("refuses other schemes, credentials, local hosts and this site", () => {
    for (const value of [
      "http://example.com",
      "javascript:alert(1)",
      "data:text/html,hi",
      "https://user:pass@example.com",
      "https://localhost/x",
      "https://127.0.0.1/x",
      "https://[::1]/x",
      "https://intranet/x",
      "https://procodrr.com/nodejs",
      "https://www.procodrr.com/x",
      "https://api.procodrr.com/v1",
      "not a url",
    ]) {
      assert.notEqual(checkDestination(value, ownHosts), null, value);
    }
  });
});

void describe("a page on this site as the destination", () => {
  const app = new Set(["courses", "learn"]);

  void it("takes the path of one of the app's pages, query and #part kept", () => {
    assert.equal(isPageDestination(" /courses/js/overview"), true);
    assert.equal(isPageDestination("https://example.com"), false);
    assert.deepEqual(
      checkPageDestination(
        "/courses/the-complete-javascript-course/overview",
        app,
      ),
      { path: "/courses/the-complete-javascript-course/overview" },
    );
    assert.deepEqual(checkPageDestination("/courses/js?ref=tm#buy", app), {
      path: "/courses/js?ref=tm#buy",
    });
  });

  void it("refuses another site, a link or anything not an app page", () => {
    for (const value of [
      "//evil.example/x",
      "/\\evil.example",
      "/web/checkout/6613aee73b832edad3938ae6",
      "/nodejs",
      "courses/js",
    ]) {
      assert.ok("problem" in checkPageDestination(value, app), value);
    }
  });
});

void it("refuses a page path that cleans up into another host's address", () => {
  for (const value of ["/.//evil.example", "/courses/..//evil.example/x"]) {
    assert.ok("problem" in checkPageDestination(value, appSegments), value);
  }
});

void describe("where a visit is sent", () => {
  void it("keeps this site's page a path, with the link's id and the visitor's query", () => {
    const location = (destination: string, query = "") =>
      visitLocation({ id: "L1", destination }, query);
    assert.equal(location("/courses/js"), "/courses/js?vl=L1");
    assert.equal(
      location("/courses/js?ref=tm&vl=old#buy", "?ref=x&utm_source=yt&vl=y"),
      "/courses/js?ref=tm&vl=L1&utm_source=yt#buy",
    );
    assert.equal(
      location("https://a.example/x", "?b=1"),
      "https://a.example/x?b=1",
    );
  });
});

void describe("our own link preview fetcher", () => {
  const agent = "VeoLMS-LinkPreview/1.0";

  void it("is not a visit to the API", () => {
    assert.equal(isPreviewAgent(agent), true);
    assert.equal(isPreviewAgent("Mozilla/5.0"), false);
  });

  void it("is not a visit to the website Worker", async () => {
    const { handleShortLink } =
      // @ts-expect-error The Worker is plain JavaScript, with no types.
      await import("../../../../web/cloudflare/short-links.js");
    const asked: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      asked.push(new URL(String(input)).pathname);
      return Response.json({
        link: { id: "L1", destination: "/courses", mode: "redirect" },
      });
    }) as typeof fetch;
    const open = (userAgent: string) =>
      handleShortLink(
        new Request("https://site.invalid/yt", {
          headers: { "user-agent": userAgent },
        }),
        {
          LINKS_API_URL: "https://api.invalid/v1",
          ASSETS: { fetch: async () => Response.json({ segments: [] }) },
        },
        { waitUntil: () => {} },
      );
    try {
      assert.equal((await open(agent))?.status, 302);
      assert.deepEqual(asked, ["/v1/links/resolve"]);
      await open("Mozilla/5.0");
      assert.equal(asked.at(-1), "/v1/links/visits");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
