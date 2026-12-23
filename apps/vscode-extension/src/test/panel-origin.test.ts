import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { createPanel, embedAddress, type PanelView } from "../panel.ts";
import { renderPanelHtml } from "../panel-html.ts";

// A deployed site: the website and its API are on different origins.
const SITE = "https://learn.example.com";
const API_ORIGIN = "https://api.example.com";
const API = `${API_ORIGIN}/v1`;
const id = () => crypto.randomUUID();
const COURSE = { id: id(), title: "Node.js", slug: "node-js" };
const LESSON = id();
const PAGE = "/learn/node-js/lecture-3?view=notes";

const iframeSrc = (html: string) =>
  /<iframe[^>]* src="([^"]+)"/.exec(html)?.[1]?.replaceAll("&amp;", "&");
const csp = (html: string) =>
  /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];

function open() {
  const shown: string[] = [];
  const view: PanelView = {
    show: (html) => void shown.push(html),
    post: () => {},
    onMessage: () => {},
    onDidDispose: () => {},
  };
  const outline = {
    course: COURSE,
    sections: [
      {
        id: id(),
        title: "Basics",
        lessons: [
          {
            id: LESSON,
            title: "Streams",
            slug: "3",
            locked: false,
            lockReason: null,
            done: false,
            hasNotes: true,
            quizAssignmentId: null,
          },
        ],
      },
    ],
  };
  const panel = createPanel({
    api: {
      get: async (_s: string, _p: string, schema: z.ZodType) =>
        schema.parse(outline),
      post: async (_s: string, _p: string, schema: z.ZodType) =>
        schema.parse({ code: "code-1" }),
      apiBase: async () => API,
    } as never,
    createView: () => view,
    nonce: () => "NONCE",
    platform: () => ({ name: "VSCODE", version: "1" }),
    openFile: async () => {},
    readLabFiles: async () => ({ files: [], ignoredEdits: false }),
    reportLabResult: () => {},
    runLab: async () => {},
    labResults: { get: () => undefined, onChange: () => () => {} },
    openLab: async () => {},
    openNative: async () => {},
    openSite: () => {},
    showInfo: () => {},
  });
  return panel
    .open({ site: SITE, courseId: COURSE.id, lessonId: LESSON, kind: "notes" })
    .then(() => shown);
}

describe("the panel for a site whose API is on another origin", () => {
  it("loads the frame from the API origin's embed route", () => {
    const url = new URL(embedAddress(SITE, "c1", PAGE, API));
    assert.equal(url.origin, API_ORIGIN);
    assert.equal(url.pathname, "/v1/auth/editor/embed");
    assert.equal(url.searchParams.get("code"), "c1");
  });

  it("still sends the page to /editor/frame on the site itself", () => {
    const url = new URL(embedAddress(SITE, "c1", PAGE, API));
    const next = new URL(url.searchParams.get("next")!, SITE);
    assert.equal(next.origin, SITE);
    assert.equal(next.pathname, "/editor/frame");
    assert.equal(next.searchParams.get("next"), PAGE);
  });

  it("opens a lesson through the API origin and allows both origins to be framed", async () => {
    const [html] = await open();
    assert.equal(iframeSrc(html!), embedAddress(SITE, "code-1", PAGE, API));
    const policy = csp(html!)!;
    assert.match(
      policy,
      /frame-src https:\/\/learn\.example\.com https:\/\/api\.example\.com;/,
    );
    assert.ok(policy.includes("default-src 'none'"));
    assert.ok(policy.includes("script-src 'nonce-NONCE'"));
  });

  it("the relay talks to the site's origin only, never the API's", async () => {
    const [html] = await open();
    const script = /<script nonce="NONCE">([\s\S]*?)<\/script>/.exec(
      html!,
    )![1]!;
    assert.ok(script.includes(`var SITE = "${SITE}"`));
    assert.ok(!script.includes(API_ORIGIN));
  });

  it("a site with its API on its own origin lists that origin once", () => {
    const html = renderPanelHtml({
      nonce: "N",
      site: SITE,
      address: embedAddress(SITE, "c1", PAGE, `${SITE}/v1`),
      chrome: {
        crumbs: ["Course", "Section", "Lesson"],
        parts: [],
        header: { kind: "notes", title: "Notes" },
      },
    });
    assert.match(csp(html)!, /frame-src https:\/\/learn\.example\.com;/);
  });
});
