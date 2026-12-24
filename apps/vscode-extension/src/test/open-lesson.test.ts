import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { openLesson } from "../open-lesson.ts";
import type { OpenArgs } from "../tree-model.ts";

const args = (kind: OpenArgs["kind"]): OpenArgs => ({
  site: "https://learn.example.com",
  courseId: "c",
  lessonId: "l",
  kind,
});

function setup(quizOpened?: () => Promise<void>) {
  const calls: string[] = [];
  const deps = {
    openNotes: async () => void calls.push("notes"),
    openQuiz: async () => void calls.push("quiz"),
    openPanel: async (a: OpenArgs) => void calls.push(`panel:${a.kind}`),
    quizOpened:
      quizOpened ??
      (async () => {
        calls.push("examples");
      }),
  };
  return { calls, deps };
}

describe("opening a lesson row or link", () => {
  it("opens notes in VS Code, not the website panel", async () => {
    const { calls, deps } = setup();
    await openLesson(args("notes"), deps);
    assert.deepEqual(calls, ["notes"]);
  });

  it("opens a quiz in VS Code, then prepares its example files", async () => {
    const { calls, deps } = setup();
    await openLesson(args("quiz"), deps);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(calls, ["quiz", "examples"]);
  });

  it("a failing example setup does not fail the quiz", async () => {
    const { calls, deps } = setup(() => Promise.reject(new Error("disk")));
    await openLesson(args("quiz"), deps);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(calls, ["quiz"]);
  });

  it("keeps the panel for online labs and lab runs", async () => {
    const { calls, deps } = setup();
    await openLesson(args("online-lab"), deps);
    await openLesson(args("lab-run"), deps);
    assert.deepEqual(calls, ["panel:online-lab", "panel:lab-run"]);
  });
});
