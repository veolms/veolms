import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorOutlineSchema, type EditorOutline } from "@veolms/contracts";

import { id } from "../flavour.ts";
import {
  addNext,
  isWin,
  labAfterQuiz,
  nextLab,
  openAtClick,
} from "../next-item.ts";
import type { RunState } from "../run-check.ts";

const uuid = () => crypto.randomUUID();
const lab = (title: string, done = false) => ({
  assignmentId: uuid(),
  title,
  kind: "function",
  done,
});
const lesson = (
  slug: string,
  labs: ReturnType<typeof lab>[],
  locked = false,
) => ({
  id: uuid(),
  title: `Lesson ${slug}`,
  slug,
  locked,
  lockReason: locked ? "not_in_access" : null,
  done: false,
  hasNotes: false,
  quizAssignmentId: null,
  labs: locked ? [] : labs,
});
function outlineOf(...lessons: ReturnType<typeof lesson>[]): EditorOutline {
  return editorOutlineSchema.parse({
    course: {
      id: uuid(),
      title: "C",
      slug: "c",
      thumbnail: null,
      status: "published",
    },
    sections: [{ id: uuid(), title: "S", lessons }],
  });
}
const finished = (
  status: string,
  results: { passed: boolean }[],
  server?: unknown,
) =>
  ({
    phase: "finished",
    status,
    report: { results },
    server,
  }) as unknown as RunState;
const allPass = [{ passed: true }, { passed: true }];

describe("nextLab", () => {
  it("skips done labs and the current one, wraps to an earlier one, undefined when all done", () => {
    const a = lab("A");
    const b = lab("B", true);
    const c = lab("C");
    const l1 = lesson("1", [a, b, c]);
    const o = outlineOf(l1);
    const at = { lessonId: l1.id, assignmentId: b.assignmentId };
    assert.equal(nextLab(o, at)?.assignmentId, c.assignmentId);
    assert.equal(
      nextLab(o, { lessonId: l1.id, assignmentId: c.assignmentId })
        ?.assignmentId,
      a.assignmentId,
    );
    const done = outlineOf(lesson("1", [lab("X", true)]));
    const d = done.sections[0]!.lessons[0]!;
    assert.equal(
      nextLab(done, { lessonId: d.id, assignmentId: d.labs![0]!.assignmentId }),
      undefined,
    );
  });
  it("never returns a lab in a locked lesson, and continues after a locked lesson's place", () => {
    const a = lab("A");
    const l1 = lesson("1", [a]);
    const locked = lesson("2", [lab("L")], true);
    const l3 = lesson("3", [lab("Z")]);
    const o = outlineOf(l1, locked, l3);
    assert.equal(
      nextLab(o, { lessonId: locked.id, assignmentId: uuid() })?.title,
      "Z",
    );
    assert.equal(
      nextLab(o, { lessonId: l1.id, assignmentId: a.assignmentId })?.title,
      "Z",
    );
  });
  it("offers an unfinished sibling when the lab id is gone but its lesson stays", () => {
    const y = lab("Y", true);
    const z = lab("Z");
    const w = lab("W", true);
    const l1 = lesson("1", [y]);
    const l2 = lesson("2", [z]);
    const l3 = lesson("3", [w]);
    const o = outlineOf(l1, l2, l3);
    assert.equal(
      nextLab(o, { lessonId: l2.id, assignmentId: uuid() })?.title,
      "Z",
    );
  });
  it("starts from the beginning when the lesson left the outline", () => {
    const a = lab("A");
    const o = outlineOf(lesson("1", [a]));
    assert.equal(
      nextLab(o, { lessonId: uuid(), assignmentId: uuid() })?.title,
      "A",
    );
  });
});

describe("isWin", () => {
  it("is a win on a local pass while waiting or checking, not once different", () => {
    assert.equal(isWin(finished("waiting", allPass)), true);
    assert.equal(isWin(finished("checking", allPass)), true);
    assert.equal(
      isWin(finished("different", allPass, { passed: 1, total: 2 })),
      false,
    );
    assert.equal(
      isWin(finished("confirmed", allPass, { passed: 2, total: 2 })),
      true,
    );
    assert.equal(
      isWin(finished("confirmed", allPass, { passed: 1, total: 2 })),
      false,
    );
    assert.equal(isWin(finished("local", allPass)), false);
    assert.equal(isWin(finished("not-checked", allPass)), false);
    assert.equal(
      isWin(finished("waiting", [{ passed: true }, { passed: false }])),
      false,
    );
    assert.equal(isWin(finished("waiting", [])), false);
    assert.equal(isWin({ phase: "idle" }), false);
  });
});

describe("openAtClick", () => {
  const args = { site: "s", courseId: "c", lessonId: "l", assignmentId: "a" };
  function setup(over: Partial<Parameters<typeof openAtClick>[0]> = {}) {
    const calls: unknown[][] = [];
    const deps: Parameters<typeof openAtClick>[0] = {
      account: async () => "a",
      target: async () => args,
      still: () => true,
      executeCommand: async (...x: unknown[]) => void calls.push(x),
      ...over,
    };
    return { calls, open: () => openAtClick(deps) };
  }

  it("only opens the lab, the same way a click in the list does", async () => {
    const t = setup();
    assert.equal(await t.open(), true);
    assert.deepEqual(t.calls, [[id("openLab"), args]]);
  });

  it("opens nothing when the lab may not be opened any more", async () => {
    const t = setup({ target: async () => undefined });
    assert.equal(await t.open(), false);
    assert.deepEqual(t.calls, []);
  });

  it("opens nothing when another account signed in while it looked", async () => {
    let who = "a";
    const t = setup({
      account: async () => who,
      target: async () => {
        who = "b";
        return args;
      },
    });
    assert.equal(await t.open(), false);
    assert.deepEqual(t.calls, []);
  });

  it("opens nothing when the page that was clicked is not this account's or not on screen", async () => {
    const seen: unknown[] = [];
    const t = setup({
      still: (who) => {
        seen.push(who);
        return false;
      },
    });
    assert.equal(await t.open(), false);
    assert.deepEqual(seen, ["a"]);
    assert.deepEqual(t.calls, []);
  });
});

describe("labAfterQuiz", () => {
  it("takes the first undone lab of the quiz's own lesson, then the next one after it", () => {
    const done = lab("Done", true);
    const first = lab("First");
    const own = lesson("1", [done, first, lab("Second")]);
    const later = lesson("2", [lab("Later")]);
    const o = outlineOf(lesson("0", [lab("Earlier")]), own, later);
    assert.deepEqual(labAfterQuiz(o, own.id), {
      lessonId: own.id,
      assignmentId: first.assignmentId,
      title: "First",
    });
    const noneLeft = lesson("1", [lab("Done", true)]);
    const o2 = outlineOf(lesson("0", [lab("Earlier")]), noneLeft, later);
    assert.equal(labAfterQuiz(o2, noneLeft.id)?.title, "Later");
  });
  it("never offers a lab of a locked lesson, and nothing when all are done", () => {
    const locked = lesson("1", [lab("Hidden")], true);
    assert.equal(labAfterQuiz(outlineOf(locked), locked.id), undefined);
    const all = lesson("1", [lab("Done", true)]);
    assert.equal(labAfterQuiz(outlineOf(all), all.id), undefined);
  });
});

describe("addNext", () => {
  /** A result on screen, and an outline that answers when `answer` is called. */
  const waiting = () => {
    const session = {};
    const result = {};
    const on = { active: session as object | undefined, last: result };
    const shown: string[] = [];
    let answer!: (outline: string) => void;
    let fail!: (error: Error) => void;
    const done = addNext(
      () => on.active === session && on.last === result,
      () =>
        new Promise<string>((ok, no) => {
          answer = ok;
          fail = no;
        }),
      (outline) => shown.push(outline),
    );
    return {
      on,
      shown,
      done,
      answer: () => answer("o"),
      fail: () => fail(new Error("offline")),
    };
  };

  it("shows the next step on the result still on screen", async () => {
    const w = waiting();
    w.answer();
    await w.done;
    assert.deepEqual(w.shown, ["o"]);
  });
  it("shows nothing when the quiz ended meanwhile", async () => {
    const w = waiting();
    w.on.active = undefined;
    w.answer();
    await w.done;
    assert.deepEqual(w.shown, []);
  });
  it("shows nothing when Try again was pressed meanwhile", async () => {
    const w = waiting();
    w.on.last = {};
    w.answer();
    await w.done;
    assert.deepEqual(w.shown, []);
  });
  it("a failed outline means no next step, and no error", async () => {
    const w = waiting();
    w.fail();
    await w.done;
    assert.deepEqual(w.shown, []);
  });
});
