import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError } from "../api.ts";
import {
  createPanel,
  embedAddress,
  lessonPagePath,
  type PanelView,
} from "../panel.ts";
import { lockMessage } from "../tree-model.ts";

const SITE = "https://learn.example.com";
const id = () => crypto.randomUUID();
const COURSE = { id: id(), title: "Node.js", slug: "node-js" };

const lesson = (over: Record<string, unknown> = {}) => ({
  id: id(),
  title: "Streams",
  slug: "3",
  locked: false,
  lockReason: null,
  done: false,
  hasNotes: true,
  quizAssignmentId: id(),
  ...over,
});

function setup(
  opts: {
    lessons?: ReturnType<typeof lesson>[];
    embedError?: Error;
    outlineError?: Error;
    delayCode?: Promise<void>;
  } = {},
) {
  const target = lesson();
  const lessons = opts.lessons ?? [target];
  const outline = {
    course: COURSE,
    sections: [{ id: id(), title: "Basics", lessons }],
  };
  let codes = 0;
  const posted: string[] = [];
  const shown: { html: string; title: string }[] = [];
  const infos: string[] = [];
  const toPage: unknown[] = [];
  const opened: unknown[][] = [];
  const loaded: unknown[] = [];
  let created = 0;
  let onMessage: (message: unknown) => void = () => {};
  let onDispose: () => void = () => {};
  const view: PanelView = {
    show: (html, title) => void shown.push({ html, title }),
    post: (message) => void toPage.push(message),
    onMessage: (listener) => void (onMessage = listener),
    onDidDispose: (listener) => void (onDispose = listener),
  };
  const panel = createPanel({
    api: {
      apiBase: async (site: string) => `${site}/v1`,
      get: async (_site: string, path: string, schema: z.ZodType) => {
        posted.push(`GET ${path}`);
        if (opts.outlineError) throw opts.outlineError;
        return schema.parse(outline);
      },
      post: async (_site: string, path: string, schema: z.ZodType) => {
        posted.push(`POST ${path}`);
        if (opts.embedError) throw opts.embedError;
        await opts.delayCode;
        return schema.parse({ code: `code-${++codes}` });
      },
    } as never,
    createView: () => (created++, view),
    nonce: () => "NONCE",
    platform: () => ({ name: "VSCODE", version: "1.96.0" }),
    openFile: async (...args) => void opened.push(args),
    readLabFiles: async () => ({ files: [], ignoredEdits: false }),
    reportLabResult: () => {},
    runLab: async () => {},
    labResults: { get: () => undefined, onChange: () => () => {} },
    openLab: async () => {},
    openNative: async () => {},
    openSite: () => {},
    showInfo: (message) => void infos.push(message),
    loaded: (read) => void loaded.push(read),
  });
  const args = (over: Record<string, unknown> = {}) => ({
    site: SITE,
    courseId: COURSE.id,
    lessonId: target.id,
    kind: "notes" as const,
    ...over,
  });
  return {
    panel,
    args,
    target,
    posted,
    shown,
    infos,
    toPage,
    opened,
    loaded,
    outline,
    created: () => created,
    message: (m: unknown) => onMessage(m),
    dispose: () => onDispose(),
  };
}

const iframeSrc = (html: string) =>
  /<iframe[^>]* src="([^"]+)"/.exec(html)?.[1]?.replaceAll("&amp;", "&");

describe("page addresses", () => {
  it("builds the notes and quiz paths from slugs", () => {
    assert.equal(
      lessonPagePath("node-js", "3", "notes"),
      "/learn/node-js/lecture-3?view=notes",
    );
    assert.equal(
      lessonPagePath("node-js", "3", "quiz"),
      "/learn/node-js/lecture-3?view=quiz",
    );
  });

  it("keeps a slug that already has the player's form", () => {
    assert.equal(
      lessonPagePath("node-js", "lecture-3", "quiz"),
      "/learn/node-js/lecture-3?view=quiz",
    );
  });

  it("encodes a slug so it cannot add a path or a query", () => {
    assert.equal(
      lessonPagePath("a/b?c=d", "3#x", "notes"),
      "/learn/a%2Fb%3Fc%3Dd/3%23x?view=notes",
    );
  });

  it("always goes through the embed route and then /editor/frame", () => {
    const url = new URL(
      embedAddress(SITE, "c o&de", "/learn/node-js/lecture-3?view=notes"),
    );
    assert.equal(url.origin, SITE);
    assert.equal(url.pathname, "/v1/auth/editor/embed");
    assert.equal(url.searchParams.get("code"), "c o&de");
    const next = new URL(url.searchParams.get("next")!, SITE);
    assert.equal(next.pathname, "/editor/frame");
    assert.equal(next.searchParams.get("embed"), "editor");
    assert.equal(
      next.searchParams.get("next"),
      "/learn/node-js/lecture-3?view=notes",
    );
  });
});

describe("opening a lesson in the panel", () => {
  it("shows the page the outline names, through a fresh embed code", async () => {
    const t = setup();
    await t.panel.open(t.args());
    assert.deepEqual(t.posted, [
      `GET /editor/courses/${COURSE.id}/outline`,
      "POST /auth/editor/embed-code",
    ]);
    assert.equal(t.shown.length, 1);
    assert.equal(
      iframeSrc(t.shown[0]!.html),
      embedAddress(SITE, "code-1", "/learn/node-js/lecture-3?view=notes"),
    );
  });

  it("tells of the outline it read from the site, for Get started", async () => {
    const t = setup();
    await t.panel.open(t.args());
    assert.deepEqual(t.loaded, [t.outline]);
  });

  it("opens the quiz page for a quiz", async () => {
    const t = setup();
    await t.panel.open(t.args({ kind: "quiz" }));
    assert.equal(
      iframeSrc(t.shown[0]!.html),
      embedAddress(SITE, "code-1", "/learn/node-js/lecture-3?view=quiz"),
    );
  });

  it("builds the address from the outline only, whatever the arguments carry", async () => {
    const t = setup();
    await t.panel.open(
      t.args({
        next: "/admin",
        path: "/evil",
        url: "https://evil.example.com",
        quizAssignmentId: "../../x",
        slug: "evil",
      }),
    );
    const html = t.shown[0]!.html;
    assert.ok(!html.includes("evil"));
    assert.ok(!html.includes("admin"));
    assert.equal(
      iframeSrc(html),
      embedAddress(SITE, "code-1", "/learn/node-js/lecture-3?view=notes"),
    );
  });

  it("holds the page to the site's origin with a strict policy", async () => {
    const t = setup();
    await t.panel.open(t.args());
    const html = t.shown[0]!.html;
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
    assert.ok(csp);
    assert.ok(csp.includes("default-src 'none'"));
    assert.ok(csp.includes(`frame-src ${SITE}`));
    assert.ok(csp.includes("script-src 'nonce-NONCE'"));
    assert.ok(!csp.includes("*"));
    assert.ok(!csp.includes("unsafe"));
    assert.ok(html.includes('<script nonce="NONCE">'));
    assert.ok(!/<script[^>]* src=/.test(html));
  });

  it("titles the panel with the lesson", async () => {
    const t = setup();
    await t.panel.open(t.args({ kind: "quiz" }));
    assert.equal(t.shown[0]!.title, "Streams");
  });

  it("refuses a locked lesson with the lock reason and shows nothing", async () => {
    const locked = lesson({ locked: true, lockReason: "not_in_access" });
    const t = setup({ lessons: [locked] });
    await t.panel.open(t.args({ lessonId: locked.id }));
    assert.deepEqual(t.infos, [lockMessage("not_in_access")]);
    assert.equal(t.shown.length, 0);
    assert.ok(!t.posted.some((p) => p.includes("embed-code")));
  });

  it("opens only notes or a quiz, whatever kind it is asked for", async () => {
    const t = setup();
    await t.panel.open(t.args({ kind: "x&y=1" }));
    await t.panel.open(t.args({ kind: undefined }));
    assert.equal(t.shown.length, 0);
    assert.equal(t.infos.length, 2);
  });

  it("says so when the lesson is gone or has no notes or quiz, and shows nothing", async () => {
    const t = setup({
      lessons: [lesson({ hasNotes: false, quizAssignmentId: null })],
    });
    await t.panel.open(t.args({ lessonId: id() }));
    await t.panel.open({ ...t.args(), lessonId: t.target.id, kind: "notes" });
    await t.panel.open({ ...t.args(), lessonId: t.target.id, kind: "quiz" });
    assert.equal(t.infos.length, 3);
    assert.equal(t.shown.length, 0);
  });

  it("shows a plain sign-in message, and no frame, when the embed code is refused", async () => {
    const t = setup({ embedError: new ApiError(401, "Signed out") });
    await t.panel.open(t.args());
    assert.equal(t.shown.length, 1);
    const html = t.shown[0]!.html;
    assert.ok(!html.includes("<iframe"));
    assert.ok(!html.includes("<script"));
    assert.ok(
      html.includes(
        `Signed out of ${SITE}. Sign in again from the VeoLMS view.`,
      ),
    );
    assert.ok(!html.includes("/v1/auth/editor/embed"));
  });

  it("shows the same message when the outline is refused as signed out", async () => {
    const t = setup({ outlineError: new ApiError(401, "Signed out") });
    await t.panel.open(t.args());
    assert.ok(t.shown[0]!.html.includes("Sign in again from the VeoLMS view."));
    assert.ok(!t.shown[0]!.html.includes("<iframe"));
  });

  it("shows a plain failure message, and no frame, for any other failure", async () => {
    const t = setup({ embedError: new ApiError(0, "Could not reach") });
    await t.panel.open(t.args());
    const html = t.shown[0]!.html;
    assert.ok(!html.includes("<iframe"));
    assert.ok(html.includes("Could not open this page"));
  });

  it("escapes the message", async () => {
    const t = setup({ embedError: new ApiError(401, "x") });
    await t.panel.open(t.args({ site: 'https://a"><b>.example.com' }));
    assert.ok(!t.shown[0]!.html.includes("<b>"));
  });

  it("reuses one panel, and makes a new one after it was closed", async () => {
    const t = setup();
    await t.panel.open(t.args());
    await t.panel.open(t.args({ kind: "quiz" }));
    assert.equal(t.created(), 1);
    t.dispose();
    await t.panel.open(t.args());
    assert.equal(t.created(), 2);
  });

  it("reloads through a fresh embed code and the same page", async () => {
    const t = setup();
    await t.panel.open(t.args());
    await t.panel.reload();
    assert.equal(t.shown.length, 2);
    assert.equal(
      iframeSrc(t.shown[1]!.html),
      embedAddress(SITE, "code-2", "/learn/node-js/lecture-3?view=notes"),
    );
    assert.notEqual(iframeSrc(t.shown[0]!.html), iframeSrc(t.shown[1]!.html));
  });

  it("tells the learner to open a lesson first when there is nothing to reload", async () => {
    const t = setup();
    await t.panel.reload();
    assert.equal(t.infos.length, 1);
    assert.equal(t.shown.length, 0);
  });

  it("lets the latest open win when an earlier one is slow", async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const t = setup({ delayCode: slow });
    const first = t.panel.open(t.args({ kind: "notes" }));
    const second = t.panel.open(t.args({ kind: "quiz" }));
    release();
    await Promise.all([first, second]);
    assert.equal(t.shown.length, 1);
    assert.ok(iframeSrc(t.shown[0]!.html)!.includes("view%253Dquiz"));
  });
});

describe("the panel's bridge", () => {
  const request = (operation: string, payload: unknown, reqId = "r1") =>
    JSON.stringify({
      type: "request",
      operation,
      id: reqId,
      protocolVersion: 1,
      payload,
    });

  it("answers the page through the panel", async () => {
    const t = setup();
    await t.panel.open(t.args());
    t.message({
      kind: "page",
      data: request("init", { bridgeName: "NativeBridge", sessionId: "s" }),
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(t.toPage.length, 1);
    const reply = t.toPage[0] as { kind: string; data: string };
    assert.equal(reply.kind, "toPage");
    assert.equal(JSON.parse(reply.data).status, "success");
  });

  it("saves a file into the folder of the lesson the panel opened", async () => {
    const t = setup();
    await t.panel.open(t.args());
    t.message({ kind: "page", data: request("init", { sessionId: "s" }) });
    t.message({
      kind: "page",
      data: request("invoke", {
        path: "editor:openFile",
        args: ["a.js", "x"],
        sessionId: "s",
      }),
    });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(t.opened, [
      [{ site: SITE, courseSlug: "node-js", lessonSlug: "3" }, "a.js", "x"],
    ]);
  });

  it("refuses to save a file before any lesson was opened", async () => {
    const t = setup({ embedError: new ApiError(401, "x") });
    await t.panel.open(t.args());
    t.message({ kind: "page", data: request("init", { sessionId: "s" }) });
    await new Promise((r) => setImmediate(r));
    assert.equal(t.toPage.length, 0); // no bridge is offered next to a message page
    assert.deepEqual(t.opened, []);
  });

  it("ignores messages that are not the relay's", async () => {
    const t = setup();
    await t.panel.open(t.args());
    for (const message of [
      null,
      "x",
      { kind: "other" },
      { kind: "page", data: 5 },
    ])
      t.message(message);
    await new Promise((r) => setImmediate(r));
    assert.equal(t.toPage.length, 0);
  });
});

describe("online labs", () => {
  const lab = { assignmentId: id(), title: "Page", kind: "web", done: false };

  it("opens the practice page of a lab on the lesson", async () => {
    const withLab = lesson({ labs: [lab] });
    const t = setup({ lessons: [withLab] });
    await t.panel.open(
      t.args({
        lessonId: withLab.id,
        kind: "online-lab",
        assignmentId: lab.assignmentId,
      }),
    );
    const next = new URL(iframeSrc(t.shown[0]!.html)!).searchParams.get(
      "next",
    )!;
    assert.equal(
      new URL(next, SITE).searchParams.get("next"),
      `/practice/node-js/${lab.assignmentId}`,
    );
    assert.equal(t.shown[0]!.title, "Streams");
  });

  it("says so when the lab is not on the lesson", async () => {
    const withLab = lesson({ labs: [lab] });
    const t = setup({ lessons: [withLab] });
    await t.panel.open(
      t.args({ lessonId: withLab.id, kind: "online-lab", assignmentId: id() }),
    );
    assert.deepEqual(t.infos, ["This lab is no longer in the course."]);
    assert.equal(t.shown.length, 0);
  });
});
