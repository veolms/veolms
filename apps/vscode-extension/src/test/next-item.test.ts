import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorOutlineSchema, type EditorOutline } from "@veolms/contracts";

import { id } from "../flavour.ts";
import { isWin, nextAtClick, nextLab, winModel } from "../next-item.ts";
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

describe("isWin and winModel", () => {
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
  it("offers next, and marks nothing done; drops it when the server disagrees", () => {
    const a = lab("A");
    const b = lab("B");
    const l1 = lesson("1", [a, b]);
    const o = outlineOf(l1);
    const snapshot = JSON.stringify(o);
    const at = {
      site: "s",
      courseId: o.course.id,
      lessonId: l1.id,
      assignmentId: a.assignmentId,
    };
    const w = winModel(finished("waiting", allPass), o, at);
    assert.equal(w.win, true);
    assert.equal(w.next?.title, "B");
    assert.equal(w.next?.args.assignmentId, b.assignmentId);
    assert.equal(JSON.stringify(o), snapshot);
    assert.equal(
      nextLab(o, { lessonId: l1.id, assignmentId: b.assignmentId })
        ?.assignmentId,
      a.assignmentId,
    );
    assert.deepEqual(winModel(finished("different", allPass), o, at), {
      win: false,
    });
    assert.deepEqual(
      winModel(finished("waiting", [{ passed: false }]), o, at),
      {
        win: false,
      },
    );
    assert.equal(
      winModel(finished("waiting", allPass), undefined, at).next,
      undefined,
    );
  });
});

describe("nextAtClick", () => {
  const setup = () => {
    const a = lab("A");
    const b = lab("B");
    const l1 = lesson("1", [a, b]);
    const o = outlineOf(l1);
    const at = {
      site: "s",
      courseId: o.course.id,
      lessonId: l1.id,
      assignmentId: a.assignmentId,
    };
    return { o, at, b, l1 };
  };
  it("only opens the lab", async () => {
    const { o, at, b } = setup();
    const calls: unknown[][] = [];
    const spy = (...x: unknown[]) => void calls.push(x);
    const deps = {
      state: () => finished("waiting", allPass),
      outline: async () => o,
      account: async () => "a",
      ranUnder: () => "a",
      executeCommand: async (...x: unknown[]) => void spy("exec", ...x),
      api: { post: spy, put: spy },
      reportResult: spy,
      writeOutline: spy,
    };
    assert.equal(await nextAtClick(deps as never, at), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]![0], "exec");
    assert.equal(calls[0]![1], id("openLab"));
    assert.equal(
      (calls[0]![2] as { assignmentId: string }).assignmentId,
      b.assignmentId,
    );
  });
  it("opens nothing when the next lab's lesson locked, or the server disagreed", async () => {
    const { at, o } = setup();
    let opened = 0;
    const lockedOutline = outlineOf(
      {
        ...o.sections[0]!.lessons[0]!,
        id: at.lessonId,
        labs: [o.sections[0]!.lessons[0]!.labs![0]!],
      } as never,
      lesson("2", [lab("Q")], true),
    );
    const exec = async () => void opened++;
    assert.equal(
      await nextAtClick(
        {
          state: () => finished("waiting", allPass),
          outline: async () => lockedOutline,
          account: async () => "a",
          ranUnder: () => "a",
          executeCommand: exec,
        },
        at,
      ),
      false,
    );
    assert.equal(
      await nextAtClick(
        {
          state: () => finished("different", allPass),
          outline: async () => o,
          account: async () => "a",
          ranUnder: () => "a",
          executeCommand: exec,
        },
        at,
      ),
      false,
    );
    assert.equal(opened, 0);
  });
  it("opens nothing when another account signed in while it looked", async () => {
    const { o, at } = setup();
    let who = "a";
    let opened = 0;
    const deps = {
      state: () => finished("waiting", allPass),
      outline: async () => {
        who = "b";
        return o;
      },
      account: async () => who,
      ranUnder: () => "a",
      executeCommand: async () => void opened++,
    };
    assert.equal(await nextAtClick(deps, at), false);
    assert.equal(opened, 0);
  });
  it("opens nothing when the run was made under another account than the click", async () => {
    const { o, at } = setup();
    let opened = 0;
    const deps = {
      state: () => finished("waiting", allPass),
      outline: async () => o,
      account: async () => "b",
      ranUnder: () => "a",
      executeCommand: async () => void opened++,
    };
    assert.equal(await nextAtClick(deps, at), false);
    assert.equal(opened, 0);
  });
});
