import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import type { NodeCheck } from "../lab-run.ts";
import type { QuestionCode } from "../quiz-model.ts";
import { runQuizCode } from "../quiz-run.ts";
import { PROGRAM_MS } from "../run-check.ts";

const QUIZ = "6c1c5d0e-3f0e-4a64-9a37-0a7d4f9b2e11";
const code: QuestionCode = {
  language: "js",
  code: "console.log(2)",
  runnable: true,
  ext: ".js",
};

const made: string[] = [];
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true });
});

async function setup(opts: { node?: NodeCheck } = {}) {
  const storageRoot = await realpath(
    await mkdtemp(join(tmpdir(), "veolms-quizrun-")),
  );
  made.push(storageRoot);
  const calls: string[] = [];
  const problems: string[] = [];
  const ran: unknown[] = [];
  const signal = new AbortController().signal;
  const deps = {
    storageRoot,
    terminal: {
      show: () => void calls.push("show"),
      clear: () => void calls.push("clear"),
      runProgram: async (a: unknown) => {
        calls.push("run");
        ran.push(a);
        return "";
      },
    },
    nodeFor: async (): Promise<NodeCheck> => {
      calls.push("node?");
      return opts.node ?? { ok: true, node: "node", version: "v22.18.0" };
    },
    nodeProblem: async (c: { message: string }) => {
      problems.push(c.message);
    },
    port: async () => 4321,
  };
  return { deps, storageRoot, calls, problems, ran, signal };
}

describe("running a question's code", () => {
  it("shows the terminal first, before anything slow, so the learner sees the output", async () => {
    const t = await setup();
    await runQuizCode(t.deps, QUIZ, code, "Question 1.js", t.signal);
    assert.deepEqual(t.calls, ["show", "node?", "clear", "run"]);
  });

  it("writes the code as Question 1.js in a folder of its own quiz, under our storage", async () => {
    const t = await setup();
    await runQuizCode(t.deps, QUIZ, code, "Question 1.js", t.signal);
    const folder = join(t.storageRoot, "quiz-run", QUIZ);
    assert.deepEqual(await readdir(folder), ["Question 1.js"]);
    assert.equal(
      await readFile(join(folder, "Question 1.js"), "utf8"),
      "console.log(2)",
    );
    assert.deepEqual(t.ran, [
      {
        node: "node",
        folder,
        entry: "Question 1.js",
        port: 4321,
        waitMs: PROGRAM_MS,
        signal: t.signal,
      },
    ]);
  });

  it("runs with the Node.js it is given, such as VS Code's own copy", async () => {
    const t = await setup({
      node: { ok: true, node: "/vs/code", version: "v22.18.0", none: true },
    });
    await runQuizCode(t.deps, QUIZ, code, "Question 1.js", t.signal);
    assert.equal((t.ran[0] as { node: string }).node, "/vs/code");
  });

  it("tells the learner and runs nothing when no Node.js can run it", async () => {
    const t = await setup({ node: { ok: false, message: "too old" } });
    await runQuizCode(t.deps, QUIZ, code, "Question 1.js", t.signal);
    assert.deepEqual(t.problems, ["too old"]);
    assert.ok(!t.calls.includes("run"));
  });

  it("refuses a folder or file name that is not plain, writing and showing nothing", async () => {
    const t = await setup();
    for (const [quiz, file] of [
      ["../outside", "Question 1.js"],
      [`${QUIZ}/x`, "Question 1.js"],
      [QUIZ, "../Question 1.js"],
      [QUIZ, "Question 1.js; rm"],
      [QUIZ, "main.js"],
    ] as const)
      await runQuizCode(t.deps, quiz, code, file, t.signal);
    assert.deepEqual(t.calls, []);
    assert.deepEqual(await readdir(t.storageRoot), []);
  });
});
