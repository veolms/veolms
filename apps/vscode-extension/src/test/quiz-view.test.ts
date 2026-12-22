import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";

import { id } from "../flavour.ts";

// quiz-view imports VS Code itself: stand in the little of it that opening a quiz uses.
let onCommand: (command: string) => void = () => {};
(globalThis as { fakeVscode?: unknown }).fakeVscode = {
  EventEmitter: class {
    fire() {}
  },
  commands: { executeCommand: async (c: string) => onCommand(c) },
  window: { tabGroups: { all: [], close: async () => {} } },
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

/** Opens a quiz, pressing "All lessons" as the given command runs. */
async function leaveAt(command: string) {
  const { createQuizView } = await import("../quiz-view.ts");
  const did: string[] = [];
  let press = () => {};
  const view = createQuizView({
    api: {
      get: async (_site: string, path: string) => {
        did.push(`GET ${path}`);
        throw new Error("offline");
      },
    } as never,
    who: async () => "asha",
    model: {
      outline: async () => {
        throw new Error("offline");
      },
    },
    strip: {
      showQuiz: (_model, send) => {
        did.push("show");
        press = () => send({ type: "lessons" });
      },
      endQuiz: () => {},
    },
    focus: { enter: async () => void did.push("enter focus") },
    tips: { for: () => undefined, done: async () => {} },
    terminal: { dispose: () => {} } as never,
    storageRoot: "",
    nodeVersion: async () => "",
    showInfo: () => {},
    showError: () => {},
    log: () => {},
  });
  onCommand = (c) => {
    if (c === command) press();
    // What the extension registers for it ends the quiz first.
    else if (c === id("leaveFocus")) view.end();
  };
  await view.openQuiz({
    kind: "quiz",
    site: "https://a.example.com",
    courseId: "c",
    lessonId: "l",
    quizAssignmentId: "a",
  });
  return did;
}

describe("quiz view: All lessons while the quiz is opening", () => {
  it("before focus mode is asked for: it is not entered", async () => {
    assert.deepEqual(await leaveAt("setContext"), ["show"]);
  });

  for (const command of [
    `${id("quizStrip")}.focus`,
    "workbench.action.focusActiveEditorGroup",
  ])
    it(`during ${command}: the quiz is not read or started`, async () => {
      assert.deepEqual(await leaveAt(command), ["show", "enter focus"]);
    });
});
