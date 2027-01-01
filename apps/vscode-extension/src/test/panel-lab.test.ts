import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { createPanel, embedAddress, type PanelView } from "../panel.ts";
import { lockMessage } from "../tree-model.ts";

const SITE = "https://learn.example.com";
const id = () => crypto.randomUUID();
const COURSE = { id: id(), title: "Node.js", slug: "node-js" };
const FILES = {
  files: [{ path: "index.js", content: "x" }],
  ignoredEdits: false,
};

const lab = (over: Record<string, unknown> = {}) => ({
  assignmentId: id(),
  title: "Double it",
  kind: "function",
  done: false,
  ...over,
});
const lesson = (over: Record<string, unknown> = {}) => ({
  id: id(),
  title: "Streams",
  slug: "3",
  locked: false,
  lockReason: null,
  done: false,
  hasNotes: true,
  quizAssignmentId: null,
  labs: [lab()],
  ...over,
});

function setup(target = lesson()) {
  const outline = {
    course: COURSE,
    sections: [{ id: id(), title: "Basics", lessons: [target] }],
  };
  const shown: { html: string; title: string }[] = [];
  const infos: string[] = [];
  const toPage: { data: string }[] = [];
  const reads: string[] = [];
  const results: unknown[] = [];
  const runs: unknown[] = [];
  let onMessage: (message: unknown) => void = () => {};
  let onDispose: () => void = () => {};
  const view: PanelView = {
    show: (html, title) => void shown.push({ html, title }),
    post: (message) => void toPage.push(message as { data: string }),
    onMessage: (listener) => void (onMessage = listener),
    onDidDispose: (listener) => void (onDispose = listener),
  };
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
    readLabFiles: async (assignmentId) => {
      reads.push(assignmentId);
      return FILES;
    },
    reportLabResult: (a, passed, total) =>
      void results.push([a.assignmentId, a.lessonId, passed, total]),
    runLab: async (a) => void runs.push(a.assignmentId),
    labResults: { get: () => undefined, onChange: () => () => {} },
    openLab: async () => {},
    openNative: async () => {},
    openSite: () => {},
    showInfo: (message) => void infos.push(message),
  });
  let n = 0;
  const send = async (operation: string, payload: unknown, extra = {}) => {
    const before = toPage.length;
    onMessage({
      kind: "page",
      data: JSON.stringify({
        type: "request",
        id: `r${++n}`,
        operation,
        payload,
        ...extra,
      }),
    });
    for (let i = 0; i < 20 && toPage.length === before; i++)
      await new Promise((r) => setImmediate(r));
    return toPage.length > before ? JSON.parse(toPage.at(-1)!.data) : undefined;
  };
  const read = async (assignmentId: string) => {
    await send("init", {}, { protocolVersion: 1 });
    return send("invoke", {
      path: "editor:readLabFiles",
      args: [assignmentId],
    });
  };
  const invoke = async (path: string, args: unknown[]) => {
    await send("init", {}, { protocolVersion: 1 });
    return send("invoke", { path, args });
  };
  const args = (assignmentId: string, over: Record<string, unknown> = {}) => ({
    site: SITE,
    courseId: COURSE.id,
    lessonId: target.id,
    kind: "lab-run" as const,
    assignmentId,
    ...over,
  });
  return {
    panel,
    shown,
    infos,
    reads,
    results,
    runs,
    invoke,
    read,
    args,
    target,
    dispose: () => onDispose(),
  };
}

describe("the Run tests panel", () => {
  it("opens the lab-run page for a local lab", async () => {
    const t = setup();
    const lab0 = t.target.labs[0]!;
    await t.panel.open(t.args(lab0.assignmentId));
    const html = t.shown[0]!.html.replaceAll("&amp;", "&");
    assert.ok(
      html.includes(
        embedAddress(
          SITE,
          "code-1",
          `/editor/lab-run?assignment=${lab0.assignmentId}`,
          `${SITE}/v1`,
        ),
      ),
    );
    assert.equal(t.shown[0]!.title, "Streams");
  });

  it("says so for a lab that is gone, a locked lesson, and a web lab", async () => {
    const gone = setup();
    await gone.panel.open(gone.args(id()));
    assert.deepEqual(gone.infos, ["This lab is no longer in the course."]);

    const locked = setup(lesson({ locked: true, lockReason: "not_in_access" }));
    await locked.panel.open(locked.args(locked.target.labs[0]!.assignmentId));
    assert.deepEqual(locked.infos, [lockMessage("not_in_access")]);

    const web = setup(lesson({ labs: [lab({ kind: "web" })] }));
    await web.panel.open(web.args(web.target.labs[0]!.assignmentId));
    assert.deepEqual(web.infos, ["This lab runs online only."]);
    assert.equal(web.shown.length, 0);
  });

  it("answers readLabFiles for the opened lab only", async () => {
    const t = setup();
    const opened = t.target.labs[0]!.assignmentId;
    await t.panel.open(t.args(opened));
    const ok = await t.read(opened);
    assert.equal(ok.status, "success");
    assert.deepEqual(t.reads, [opened]);

    const other = await t.read(id());
    assert.equal(other.error.code, "READ_LAB_FILES_FAILED");
    assert.equal(other.error.message, "This page was not opened for that lab.");
    assert.deepEqual(t.reads, [opened]);
  });

  it("refuses readLabFiles once the panel shows notes instead", async () => {
    const t = setup();
    const opened = t.target.labs[0]!.assignmentId;
    await t.panel.open(t.args(opened));
    await t.panel.open(
      t.args(opened, { kind: "notes", assignmentId: undefined }),
    );
    const reply = await t.read(opened);
    assert.equal(reply.error.code, "READ_LAB_FILES_FAILED");
    assert.equal(reply.error.message, "This page was not opened for that lab.");
    assert.deepEqual(t.reads, []);
  });

  it("answers nothing after the panel is closed", async () => {
    const t = setup();
    const opened = t.target.labs[0]!.assignmentId;
    await t.panel.open(t.args(opened));
    t.dispose();
    assert.equal(await t.read(opened), undefined);
    assert.deepEqual(t.reads, []);
  });

  it("takes a result and a run for the opened lab only", async () => {
    const t = setup();
    const opened = t.target.labs[0]!.assignmentId;
    await t.panel.open(t.args(opened));
    assert.equal(
      (await t.invoke("editor:labResult", [opened, { passed: 1, total: 2 }]))
        .status,
      "ack",
    );
    assert.equal((await t.invoke("editor:runLab", [opened])).status, "ack");
    assert.deepEqual(t.results, [[opened, t.target.id, 1, 2]]);
    assert.deepEqual(t.runs, [opened]);

    const other = id();
    const result = await t.invoke("editor:labResult", [
      other,
      { passed: 2, total: 2 },
    ]);
    assert.equal(
      result.error.message,
      "This page was not opened for that lab.",
    );
    const run = await t.invoke("editor:runLab", [other]);
    assert.equal(run.error.message, "This page was not opened for that lab.");
    assert.equal(t.results.length, 1);
    assert.equal(t.runs.length, 1);
  });

  it("refuses a result and a run once the panel shows notes instead", async () => {
    const t = setup();
    const opened = t.target.labs[0]!.assignmentId;
    await t.panel.open(t.args(opened));
    await t.panel.open(
      t.args(opened, { kind: "notes", assignmentId: undefined }),
    );
    assert.ok(
      (await t.invoke("editor:labResult", [opened, { passed: 1, total: 2 }]))
        .error,
    );
    assert.ok((await t.invoke("editor:runLab", [opened])).error);
    assert.deepEqual(t.results, []);
    assert.deepEqual(t.runs, []);
  });
});
