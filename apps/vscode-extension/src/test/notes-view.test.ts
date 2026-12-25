import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";

import type { NotesArgs } from "../notes.ts";

type Uri = { path: string; query: string };
let read: (uri: Uri) => string | Promise<string> = () => "";
let opened: Uri | undefined;
// notes-view imports VS Code itself: stand in the little of it that a notes tab uses.
(globalThis as { fakeVscode?: unknown }).fakeVscode = {
  EventEmitter: class {
    fire() {}
  },
  Uri: { from: (parts: Uri) => parts },
  Disposable: { from: () => ({ dispose() {} }) },
  commands: { executeCommand: async (_c: string, uri: Uri) => (opened = uri) },
  workspace: {
    registerTextDocumentContentProvider: (
      _scheme: string,
      provider: { provideTextDocumentContent: typeof read },
    ) => (read = provider.provideTextDocumentContent),
  },
};
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "vscode"
      ? { url: "fake:vscode", shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) =>
    url === "fake:vscode"
      ? {
          format: "commonjs",
          source: "module.exports = globalThis.fakeVscode",
          shortCircuit: true,
        }
      : next(url, context),
});

it("a notes tab brought back after a restart reads the same notes again", async () => {
  const { createNotesView } = await import("../notes-view.ts");
  const asked: NotesArgs[] = [];
  const start = () => {
    const view = createNotesView({
      notes: {
        open: async (args) => {
          const { site, courseId, lessonId } = args;
          asked.push({ site, courseId, lessonId });
          return { markdown: "# Arrays", name: "Arrays" };
        },
        tryIt: async () => undefined,
      },
      focus: { leave: async () => {} },
      endQuiz: () => false,
      registerExamples: () => {},
      showInfo: () => {},
      showError: () => {},
      log: () => {},
    });
    view.register();
    return view;
  };
  const args = { site: "https://a.example.com", courseId: "c", lessonId: "l" };
  await start().openNotes({ kind: "notes", ...args });
  assert.ok(opened);
  start(); // the restart: nothing is remembered but the tab's address
  assert.equal(await read(opened), "# Arrays");
  assert.deepEqual(asked, [args, args]);
  // A tab from before this: its address does not say which course.
  assert.equal(await read({ path: "/m/Maps.md", query: "" }), "");
});
