import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { openLesson } from "../open-lesson.ts";
import { lockMessage, type OpenArgs } from "../tree-model.ts";

const args = (kind: OpenArgs["kind"]): OpenArgs => ({
  site: "https://learn.example.com",
  courseId: "c",
  lessonId: "l",
  kind,
});

function setup(
  quizOpened?: () => Promise<void>,
  outline: () => Promise<unknown> = async () => ({ sections: [] }),
) {
  const calls: string[] = [];
  const deps = {
    outline: outline as never,
    openLab: async (a: { assignmentId: string }) =>
      void calls.push(`lab:${a.assignmentId}`),
    showInfo: (m: string) => void calls.push(m),
    showError: (m: string) => void calls.push(m),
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

describe("a website link to a lab", () => {
  const lesson = (over: Record<string, unknown> = {}) => ({
    id: "l",
    locked: false,
    lockReason: null,
    labs: [
      { assignmentId: "fn", kind: "function" },
      { assignmentId: "srv", kind: "node" },
      { assignmentId: "page", kind: "web" },
    ],
    ...over,
  });
  const open = async (assignmentId: string, one = lesson()) => {
    const { calls, deps } = setup(undefined, async () => ({
      sections: [{ lessons: [one] }],
    }));
    await openLesson({ ...args("lab"), assignmentId }, deps);
    return calls;
  };

  it("opens it as a click on its row does", async () => {
    assert.deepEqual(await open("fn"), ["lab:fn"]);
    assert.deepEqual(await open("srv"), ["lab:srv"]);
    assert.deepEqual(await open("page"), ["panel:online-lab"]);
  });

  it("says why not, in the same words as elsewhere", async () => {
    assert.deepEqual(await open("gone"), [
      "This lab is no longer in the course.",
    ]);
    assert.deepEqual(await open("fn", lesson({ id: "other" })), [
      "This lesson is no longer in the course.",
    ]);
    assert.deepEqual(
      await open("fn", lesson({ locked: true, lockReason: "not_in_access" })),
      [lockMessage("not_in_access")],
    );
  });

  it("says so when the outline cannot be read", async () => {
    const { calls, deps } = setup(undefined, async () => {
      throw new Error("offline");
    });
    await openLesson({ ...args("lab"), assignmentId: "fn" }, deps);
    assert.deepEqual(calls, [
      "The lab could not be opened. Check your connection, then try again.",
    ]);
  });
});
