import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorOutlineSchema, type EditorOutline } from "@veolms/contracts";

import { continueTarget, createLastOpened } from "../last-opened.ts";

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
  o: { locked?: boolean; done?: boolean } = {},
) => ({
  id: uuid(),
  title: `Lesson ${slug}`,
  slug,
  locked: !!o.locked,
  lockReason: o.locked ? "not_in_access" : null,
  done: !!o.done,
  hasNotes: true,
  quizAssignmentId: uuid(),
  labs: o.locked ? [] : labs,
});
const outlineOf = (...lessons: ReturnType<typeof lesson>[]): EditorOutline =>
  editorOutlineSchema.parse({
    course: {
      id: uuid(),
      title: "C",
      slug: "c",
      thumbnail: null,
      status: "published",
    },
    sections: [{ id: uuid(), title: "S", lessons }],
  });

describe("continueTarget", () => {
  it("keeps an unfinished lab, moves on from a done one", () => {
    const a = lab("A");
    const b = lab("B");
    const l = lesson("1", [a, b]);
    const o = outlineOf(l);
    const last = {
      kind: "lab" as const,
      courseId: o.course.id,
      lessonId: l.id,
      assignmentId: a.assignmentId,
      title: "A",
      at: 1,
    };
    assert.equal(continueTarget(last, o)?.assignmentId, a.assignmentId);
    const o2 = outlineOf({ ...l, labs: [{ ...a, done: true }, b] });
    assert.equal(continueTarget(last, o2)?.assignmentId, b.assignmentId);
  });
  it("falls back when the course differs or the quiz is gone", () => {
    const l = lesson("1", [lab("A")]);
    const z = lesson("2", [lab("Z")]);
    const o = outlineOf(l, z);
    const base = { courseId: o.course.id, lessonId: l.id, title: "Q", at: 1 };
    assert.equal(
      continueTarget({ ...base, kind: "notes", courseId: uuid() }, o)?.title,
      "Z",
    );
    assert.equal(
      continueTarget({ ...base, kind: "quiz", assignmentId: uuid() }, o)?.kind,
      "lab",
    );
    assert.equal(
      continueTarget(
        { ...base, kind: "quiz", assignmentId: l.quizAssignmentId },
        o,
      )?.kind,
      "quiz",
    );
  });
  it("gives the next lab, or nothing, when the lesson is locked", () => {
    const a = lab("A");
    const l = lesson("1", [a], { locked: true });
    const z = lesson("2", [lab("Z")]);
    const last = {
      kind: "lab" as const,
      courseId: "c",
      lessonId: l.id,
      assignmentId: a.assignmentId,
      title: "A",
      at: 1,
    };
    assert.equal(continueTarget(last, outlineOf(l, z))?.title, "Z");
    assert.equal(continueTarget(last, outlineOf(l)), undefined);
    assert.equal(continueTarget(undefined, outlineOf(l, z)), undefined);
    assert.equal(continueTarget(last, undefined), undefined);
  });
  it("quiz: passed moves on, unknown stays; notes: done lesson moves on", () => {
    const l = lesson("1", []);
    const z = lesson("2", [lab("Z")]);
    const o = outlineOf(l, z);
    const quiz = {
      kind: "quiz" as const,
      courseId: o.course.id,
      lessonId: l.id,
      assignmentId: l.quizAssignmentId,
      title: "Q",
      at: 1,
    };
    assert.equal(continueTarget(quiz, o, true)?.title, "Z");
    assert.equal(continueTarget(quiz, o, undefined)?.kind, "quiz");
    assert.equal(continueTarget(quiz, o, false)?.kind, "quiz");
    const notes = {
      kind: "notes" as const,
      courseId: o.course.id,
      lessonId: l.id,
      title: "N",
      at: 1,
    };
    assert.equal(continueTarget(notes, o)?.kind, "notes");
    const o2 = outlineOf({ ...l, done: true }, z);
    assert.equal(
      continueTarget({ ...notes, lessonId: o2.sections[0]!.lessons[0]!.id }, o2)
        ?.title,
      "Z",
    );
  });
});

describe("createLastOpened", () => {
  it("keeps accounts apart", async () => {
    const store = new Map<string, unknown>();
    const memento = {
      get: <T>(k: string) => store.get(k) as T | undefined,
      update: async (k: string, v: unknown) => void store.set(k, v),
    };
    const l = createLastOpened(memento, () => 7);
    await l.set("s", "A", {
      kind: "notes",
      courseId: "c",
      lessonId: "x",
      title: "N",
    });
    assert.equal(l.get("s", "A")?.at, 7);
    assert.equal(l.get("s", "B"), undefined);
    assert.equal(l.get("t", "A"), undefined);
  });
});
