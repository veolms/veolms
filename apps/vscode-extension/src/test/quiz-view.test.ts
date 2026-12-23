import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";

import { id } from "../flavour.ts";
import type { QuizStripMessage, QuizStripModel } from "../quiz-strip-html.ts";
import { createTips } from "../tips.ts";

// quiz-view imports VS Code itself: stand in the little of it that opening a quiz uses.
let onCommand: (command: string) => void = () => {};
let editors: string[] = [];
(globalThis as { fakeVscode?: unknown }).fakeVscode = {
  EventEmitter: class {
    fire() {}
  },
  Uri: { from: (parts: unknown) => parts },
  ViewColumn: { One: 1 },
  commands: { executeCommand: async (c: string) => onCommand(c) },
  window: {
    tabGroups: { all: [], close: async () => {} },
    showTextDocument: async (uri: { path: string }) =>
      void editors.push(uri.path),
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
    nodeFor: async () => ({ ok: false, message: "" }),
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

/** A quiz of one question, open in the panel. */
async function openOne(
  questionType: "single_choice" | "short_answer",
  prompt = "Why?",
  nextPrompt?: string,
) {
  editors = [];
  const closed = { output: 0 };
  const { createQuizView } = await import("../quiz-view.ts");
  const kept = new Map<string, unknown>();
  const tips = createTips({
    get: <T>(key: string) => kept.get(key) as T | undefined,
    update: async (key: string, value: unknown) => void kept.set(key, value),
  });
  const drawn: QuizStripModel[] = [];
  let send: (m: QuizStripMessage) => void = () => {};
  const options = [
    { id: "o1", text: "a" },
    { id: "o2", text: "b" },
  ];
  const view = createQuizView({
    api: {
      get: async (_site: string, path: string) => {
        if (path.endsWith("/quiz-assignments"))
          return [{ id: "a", quizTitle: "Arrays", maxAttempts: 2 }];
        if (path === "/me/quizzes") return { assignments: [] };
        return [];
      },
      post: async () => ({
        id: "t1",
        attemptNumber: 1,
        answers: {},
        questions: [prompt, ...(nextPrompt ? [nextPrompt] : [])].map(
          (text, i) => ({
            id: `q${i + 1}`,
            prompt: text,
            questionType,
            options,
          }),
        ),
      }),
      put: async () => ({}),
    } as never,
    who: async () => "asha",
    model: {
      outline: async () => {
        throw new Error("offline");
      },
    },
    strip: {
      showQuiz: (model, press) => {
        drawn.push(model);
        send = press;
      },
      endQuiz: () => {},
    },
    focus: { enter: async () => {} },
    tips,
    terminal: { dispose: () => void closed.output++ } as never,
    storageRoot: "",
    nodeFor: async () => ({ ok: false, message: "" }),
    showInfo: () => {},
    showError: () => {},
    log: () => {},
  });
  onCommand = () => {};
  await view.openQuiz({
    kind: "quiz",
    site: "https://a.example.com",
    courseId: "c",
    lessonId: "l",
    quizAssignmentId: "a",
  });
  const tipOf = () => {
    const last = drawn.at(-1)!;
    return last.kind === "question" ? last.tip?.id : undefined;
  };
  assert.equal(drawn.at(-1)!.kind, "question");
  return {
    view,
    tips,
    drawn,
    closed,
    send: (m: QuizStripMessage) => send(m),
    tipOf,
    keysKnown: () => !tips.for({ in: "quiz", choices: true }),
  };
}

describe("quiz view: the question's file", () => {
  it("opens for a question with code", async () => {
    await openOne("single_choice", "What prints?\n```js\nconsole.log(1)\n```");
    assert.deepEqual(editors, ["/a/Question 1.js"]);
  });

  it("does not for one without: the notes stay as they are", async () => {
    await openOne("single_choice");
    assert.deepEqual(editors, []);
  });
});

describe("quiz view: the run output", () => {
  const CODE = "What prints?\n```js\nconsole.log(1)\n```";
  const next = async (nextPrompt: string) => {
    const t = await openOne("single_choice", CODE, nextPrompt);
    t.closed.output = 0;
    t.send({ type: "next" });
    await new Promise((r) => setTimeout(r, 10));
    return t.closed.output;
  };

  it("closes when the next question has no file, or it would cover later code", async () => {
    assert.equal(await next("Why?"), 1);
  });

  it("stays beside the next question's code", async () => {
    assert.equal(await next(CODE), 0);
  });
});

describe("quiz view: the keys tip", () => {
  it("a number key on the page marks it done", async () => {
    const t = await openOne("single_choice");
    assert.equal(t.tipOf(), "keys");
    t.send({ type: "pick", n: 1, key: true });
    assert.ok(t.keysKnown());
    assert.equal(t.tipOf(), undefined);
  });

  it("a number key in the code editor does too", async () => {
    const t = await openOne("single_choice");
    t.view.pickKey(0);
    assert.ok(t.keysKnown());
  });

  it("a click does not", async () => {
    const t = await openOne("single_choice");
    t.send({ type: "pick", n: 1 });
    assert.ok(!t.keysKnown());
    assert.equal(t.tipOf(), "keys");
  });

  it("Show tips again draws the page only when its tip changes", async () => {
    const written = await openOne("short_answer");
    const before = written.drawn.length;
    await written.tips.again();
    written.view.redraw();
    // A redraw would wipe the answer being typed.
    assert.equal(written.drawn.length, before);

    const choice = await openOne("single_choice");
    await choice.tips.done("keys");
    choice.view.redraw();
    assert.equal(choice.tipOf(), undefined);
    await choice.tips.again();
    choice.view.redraw();
    assert.equal(choice.tipOf(), "keys");
  });
});
