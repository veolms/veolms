import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { createLabResults } from "../lab-results.ts";
import { createPanel, embedAddress, type PanelView } from "../panel.ts";

const SITE = "https://learn.example.com";
const id = () => crypto.randomUUID();
const COURSE = { id: id(), title: "Node.js", slug: "node-js" };

const lab = (over: Record<string, unknown> = {}) => ({
  assignmentId: id(),
  title: "Double it",
  kind: "function",
  done: false,
  ...over,
});

function setup(
  over: Record<string, unknown> = {},
  labs = [lab({ title: "Local lab" }), lab({ title: "Web lab", kind: "web" })],
) {
  const target = {
    id: id(),
    title: "Streams",
    slug: "3",
    locked: false,
    lockReason: null,
    done: false,
    hasNotes: true,
    quizAssignmentId: id(),
    labs,
    ...over,
  };
  const outline = {
    course: COURSE,
    sections: [{ id: id(), title: "Basics", lessons: [target] }],
  };
  const shown: { html: string; title: string; icon?: string }[] = [];
  const posted: { kind: string; html: string }[] = [];
  const openedLabs: unknown[] = [];
  const openedSites: string[] = [];
  const openedNative: unknown[] = [];
  let onMessage: (message: unknown) => void = () => {};
  let onDispose: () => void = () => {};
  const view: PanelView = {
    show: (html, title, icon) => void shown.push({ html, title, icon }),
    post: (message) => void posted.push(message as never),
    onMessage: (listener) => void (onMessage = listener),
    onDidDispose: (listener) => void (onDispose = listener),
  };
  const results = createLabResults();
  let codes = 0;
  const panel = createPanel({
    api: {
      apiBase: async (site: string) => `${site}/v1`,
      get: async (_s: string, _p: string, schema: z.ZodType) =>
        schema.parse(outline),
      post: async (_s: string, _p: string, schema: z.ZodType) =>
        schema.parse({ code: `code-${++codes}` }),
    } as never,
    createView: () => view,
    nonce: () => "NONCE",
    platform: () => ({ name: "VSCODE", version: "1" }),
    openFile: async () => {},
    readLabFiles: async () => ({ files: [], ignoredEdits: false }),
    reportLabResult: (a, passed, total) => results.set(a, passed, total),
    runLab: async () => {},
    labResults: results,
    openLab: async (a) => void openedLabs.push(a),
    openNative: async (a) => void openedNative.push(a),
    openSite: (url) => void openedSites.push(url),
    showInfo: () => {},
  });
  const args = (kind: string, assignmentId?: string) => ({
    site: SITE,
    courseId: COURSE.id,
    lessonId: target.id,
    kind: kind as "notes",
    assignmentId,
  });
  return {
    panel,
    target,
    shown,
    posted,
    openedLabs,
    openedSites,
    openedNative,
    results,
    args,
    message: (m: unknown) => onMessage(m),
    dispose: () => onDispose(),
    last: () => shown.at(-1)!,
  };
}

const settle = () => new Promise((r) => setTimeout(r, 5));
const tabs = (html: string) =>
  [
    ...html.matchAll(/<button[^>]* data-part="(\d+)"[^>]*>(.*?)<\/button>/g),
  ].map((m) => ({ index: Number(m[1]), text: m[2]!.replace(/<[^>]+>/g, "") }));
const iframeSrc = (html: string) =>
  /<iframe[^>]* src="([^"]+)"/.exec(html)?.[1]?.replaceAll("&amp;", "&");

describe("the panel's frame", () => {
  it("shows the way in, the lesson's parts in order, the header and the footer link", async () => {
    const t = setup();
    await t.panel.open(t.args("notes"));
    const html = t.last().html;
    assert.ok(html.includes("Node.js"));
    assert.ok(html.includes("Basics"));
    assert.deepEqual(
      tabs(html).map((tab) => tab.text.replace(/(Passed|Checks failing)$/, "")),
      ["Notes", "Quiz", "Local lab", "Web lab"],
    );
    assert.match(html, /data-part="0"[^>]*aria-current="true"/);
    assert.match(html, /<h1[^>]*>Notes<\/h1>/);
    assert.ok(
      html.includes(
        "Watch the video and join the discussion on learn.example.com",
      ),
    );
    // The page stays one frame, below the chrome.
    assert.equal(html.match(/<iframe/g)?.length, 1);
  });

  it("titles the panel with the lesson, and its icon is the part's tile", async () => {
    const t = setup();
    await t.panel.open(t.args("notes"));
    assert.equal(t.last().title, "Streams");
    assert.equal(t.last().icon, "notes");
    await t.panel.open(t.args("quiz"));
    assert.equal(t.last().icon, "quiz");
    await t.panel.open(t.args("online-lab", t.target.labs[1]!.assignmentId));
    assert.equal(t.last().icon, "web");
    await t.panel.open(t.args("lab-run", t.target.labs[0]!.assignmentId));
    assert.equal(t.last().icon, "practice");
    assert.equal(t.last().title, "Streams");
  });

  it("marks the lab being run as the current part, with the lab's title in the header", async () => {
    const t = setup();
    await t.panel.open(t.args("lab-run", t.target.labs[0]!.assignmentId));
    const html = t.last().html;
    assert.match(html, /data-part="2"[^>]*aria-current="true"/);
    assert.match(html, /<h1[^>]*>Local lab<\/h1>/);
    assert.ok(html.includes("Not started"));
  });

  it("shows no part tabs for a lesson with one part", async () => {
    const t = setup({ quizAssignmentId: null }, []);
    await t.panel.open(t.args("notes"));
    assert.equal(tabs(t.last().html).length, 0);
    assert.ok(t.last().html.includes("<h1"));
  });

  it("opens the notes and the quiz from their tabs inside VS Code, an online lab in the panel, and a local lab through the lab command", async () => {
    const t = setup();
    await t.panel.open(t.args("lab-run", t.target.labs[0]!.assignmentId));
    const shownBefore0 = t.shown.length;
    t.message({ kind: "openPart", index: 0 });
    t.message({ kind: "openPart", index: 1 });
    await settle();
    assert.deepEqual(t.openedNative, [
      { site: SITE, courseId: COURSE.id, lessonId: t.target.id, kind: "notes" },
      { site: SITE, courseId: COURSE.id, lessonId: t.target.id, kind: "quiz" },
    ]);
    // No website page for notes or the quiz is loaded into the panel.
    assert.equal(t.shown.length, shownBefore0);
    t.message({ kind: "openPart", index: 3 });
    await settle();
    assert.equal(
      iframeSrc(t.last().html),
      embedAddress(
        SITE,
        "code-2",
        `/practice/node-js/${t.target.labs[1]!.assignmentId}`,
      ),
    );
    const shownBefore = t.shown.length;
    t.message({ kind: "openPart", index: 2 });
    await settle();
    assert.deepEqual(t.openedLabs, [
      {
        site: SITE,
        courseId: COURSE.id,
        lessonId: t.target.id,
        assignmentId: t.target.labs[0]!.assignmentId,
      },
    ]);
    assert.equal(t.shown.length, shownBefore);
  });

  it("ignores a part number the panel never sent, and anything malformed", async () => {
    const t = setup();
    await t.panel.open(t.args("notes"));
    const before = t.shown.length;
    for (const message of [
      { kind: "openPart", index: -1 },
      { kind: "openPart", index: 4 },
      { kind: "openPart", index: 1.5 },
      { kind: "openPart", index: "1" },
      { kind: "openPart", index: Number.NaN },
      { kind: "openPart" },
      { kind: "other", index: 1 },
      null,
      "openPart",
    ])
      t.message(message);
    await settle();
    assert.equal(t.shown.length, before);
    assert.deepEqual(t.openedLabs, []);
  });

  it("ignores a part tab when the lesson has one part", async () => {
    const t = setup({ quizAssignmentId: null }, []);
    await t.panel.open(t.args("notes"));
    const before = t.shown.length;
    t.message({ kind: "openPart", index: 0 });
    await settle();
    assert.equal(t.shown.length, before);
  });

  it("opens the lesson's page on the site, built by the extension, from the footer link", async () => {
    const t = setup();
    t.message({ kind: "openSite" });
    assert.deepEqual(t.openedSites, []);
    await t.panel.open(t.args("notes"));
    t.message({ kind: "openSite", url: "https://evil.example" });
    assert.deepEqual(t.openedSites, [`${SITE}/learn/node-js/lecture-3`]);
  });

  it("shows a lab's state in its header and tab, and draws them again when a result comes", async () => {
    const t = setup();
    const local = t.target.labs[0]!;
    await t.panel.open(t.args("lab-run", local.assignmentId));
    assert.ok(t.last().html.includes("Not started"));
    const labArgs = {
      site: SITE,
      courseId: COURSE.id,
      lessonId: t.target.id,
      assignmentId: local.assignmentId,
    };
    t.results.set(labArgs, 1, 3);
    assert.equal(t.posted.length, 1);
    assert.equal(t.posted[0]!.kind, "chrome");
    assert.ok(t.posted[0]!.html.includes("2 checks failing"));
    assert.ok(t.posted[0]!.html.includes("Checks failing"));
    t.results.set(labArgs, 3, 3);
    assert.equal(t.posted.length, 2);
    assert.ok(t.posted[1]!.html.includes("Passed"));
    assert.ok(!t.posted[1]!.html.includes("failing"));
  });

  it("says one check, not 1 checks", async () => {
    const t = setup();
    const local = t.target.labs[0]!;
    await t.panel.open(t.args("lab-run", local.assignmentId));
    t.results.set(
      {
        site: SITE,
        courseId: COURSE.id,
        lessonId: t.target.id,
        assignmentId: local.assignmentId,
      },
      2,
      3,
    );
    assert.ok(t.posted[0]!.html.includes("1 check failing"));
  });

  it("starts a lab that is already done as passed", async () => {
    const t = setup({}, [lab({ title: "Done lab", done: true })]);
    await t.panel.open(t.args("lab-run", t.target.labs[0]!.assignmentId));
    assert.ok(t.last().html.includes("Passed"));
  });

  it("draws nothing again after the panel was closed", async () => {
    const t = setup();
    const local = t.target.labs[0]!;
    await t.panel.open(t.args("lab-run", local.assignmentId));
    t.dispose();
    t.results.set(
      {
        site: SITE,
        courseId: COURSE.id,
        lessonId: t.target.id,
        assignmentId: local.assignmentId,
      },
      0,
      1,
    );
    assert.deepEqual(t.posted, []);
  });

  it("escapes a lesson title that carries markup", async () => {
    const t = setup({ title: "<script>alert(1)</script>" });
    await t.panel.open(t.args("notes"));
    assert.ok(!t.last().html.includes("<script>alert"));
    assert.ok(t.last().html.includes("&lt;script&gt;alert(1)"));
  });
});
