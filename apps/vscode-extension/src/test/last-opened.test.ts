import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorOutlineSchema, type EditorOutline } from "@veolms/contracts";

import type { BarCourse } from "../labs-list.ts";
import {
  createContinue,
  createRemember,
  createLastOpened,
  type LastOpened,
} from "../last-opened.ts";

const SITE = "https://learn.example.com";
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

describe("createLastOpened", () => {
  it("keeps accounts apart", async () => {
    const store = new Map<string, unknown>();
    const memento = {
      get: <T>(k: string) => store.get(k) as T | undefined,
      update: async (k: string, v: unknown) => void store.set(k, v),
    };
    const l = createLastOpened(memento, () => 7);
    await l.set("s", "A", {
      kind: "lab",
      courseId: "c",
      lessonId: "x",
      title: "N",
    });
    assert.equal(l.get("s", "A")?.at, 7);
    assert.equal(l.get("s", "B"), undefined);
    assert.equal(l.get("t", "A"), undefined);
  });
});

describe("createContinue", () => {
  const outline = (courseId: string, ...lessons: ReturnType<typeof lesson>[]) =>
    ({
      ...outlineOf(...lessons),
      course: { ...outlineOf().course, id: courseId },
    }) as EditorOutline;
  const barLab = (
    lessonId: string,
    l: ReturnType<typeof lab>,
    online = false,
  ) => ({
    lessonId,
    assignmentId: l.assignmentId,
    title: l.title,
    done: l.done,
    here: false,
    online,
  });
  /** The bar's courses for some outlines, over the same labs it lists. */
  const barOf = (outlines: EditorOutline[]): BarCourse[] =>
    outlines.map((o) => {
      const lessons = o.sections.flatMap((s) => s.lessons);
      const labs = lessons.flatMap((l) =>
        (l.locked ? [] : (l.labs ?? [])).map((x) =>
          barLab(l.id, x as never, x.kind === "web"),
        ),
      );
      return {
        id: o.course.id,
        title: "C",
        open: true,
        done: labs.filter((x) => x.done).length,
        total: labs.length,
        lectures: [{ title: "L", labs }],
      };
    });

  function build(
    drawn: EditorOutline[],
    last?: LastOpened,
    now: EditorOutline[] = drawn,
    complete = true,
  ) {
    let account: string | undefined = "A";
    let switchTo: string | undefined;
    const asked: string[] = [];
    const c = createContinue({
      who: async () => account,
      last: (_s, acc) => (acc === "A" ? last : undefined),
      bar: async () => barOf(drawn),
      complete: () => complete,
      outline: async (_s, courseId, fresh) => {
        asked.push(`${fresh ? "fresh" : "read"} ${courseId}`);
        if (switchTo) account = switchTo;
        const found = now.find((o) => o.course.id === courseId);
        if (!found) throw new Error("could not load");
        return found;
      },
    });
    return {
      c,
      asked,
      switchOnRead: (acc: string) => (switchTo = acc),
      signIn: (acc?: string) => (account = acc),
    };
  }
  const titleOf = async (t: ReturnType<typeof build>) => {
    const action = await t.c.click(SITE);
    if (!action) return undefined;
    assert.equal(action.command, "openLab");
    return action.args.assignmentId;
  };
  const opened = (
    courseId: string,
    lessonId: string,
    l: ReturnType<typeof lab>,
    kind: LastOpened["kind"] = "lab",
  ): LastOpened => ({
    kind,
    courseId,
    lessonId,
    assignmentId: l.assignmentId,
    title: l.title,
    at: 1,
  });

  it("keeps the last opened lab while it is unfinished, after a fresh read", async () => {
    const a = lab("A");
    const b = lab("B");
    const one = lesson("1", [a, b]);
    const t = build([outline("c1", one)], opened("c1", one.id, b));
    const action = await t.c.click(SITE);
    assert.deepEqual(action, {
      command: "openLab",
      args: {
        site: SITE,
        courseId: "c1",
        lessonId: one.id,
        assignmentId: b.assignmentId,
      },
    });
    assert.deepEqual(t.asked, ["fresh c1"]);
  });

  it("after a passed last lab in a finished course, goes to the next course", async () => {
    const a = lab("A", true);
    const z = lab("Z");
    const one = lesson("1", [a]);
    const t = build(
      [outline("c1", one), outline("c2", lesson("2", [z]))],
      opened("c1", one.id, a),
    );
    assert.equal(await titleOf(t), z.assignmentId);
    assert.deepEqual(t.asked, ["fresh c2"]);
  });

  it("never offers a lab that runs on the website, last opened or next", async () => {
    const a = lab("A", true);
    const web = { ...lab("Web"), kind: "web" };
    const b = lab("B");
    const one = lesson("1", [a, web, b]);
    const o = [outline("c1", one)];
    assert.equal(
      await titleOf(build(o, opened("c1", one.id, a))),
      b.assignmentId,
    );
    assert.equal(
      await titleOf(build(o, opened("c1", one.id, web))),
      b.assignmentId,
    );
  });

  it("before anything was opened, or after a quiz, offers the first unfinished lab", async () => {
    const done = lab("Done", true);
    const a = lab("A");
    const one = lesson("1", [done, a]);
    const o = [outline("c1", one)];
    assert.equal(await titleOf(build(o)), a.assignmentId);
    assert.equal(
      await titleOf(build(o, opened("c1", one.id, lab("Quiz"), "quiz"))),
      a.assignmentId,
    );
  });

  it("keeps a lab that is not first as the target after notes and a quiz are opened", async () => {
    const a = lab("A");
    const b = lab("B");
    const one = lesson("1", [a, b]);
    const store = new Map<string, unknown>();
    const last = createLastOpened(
      {
        get: <T>(k: string) => store.get(k) as T | undefined,
        update: async (k: string, v: unknown) => void store.set(k, v),
      },
      () => 1,
    );
    await last.set(SITE, "A", opened("c1", one.id, b));
    await last.set(SITE, "A", opened("c1", one.id, a, "notes"));
    await last.set(SITE, "A", opened("c1", one.id, lab("Quiz"), "quiz"));
    assert.equal(
      await titleOf(build([outline("c1", one)], last.get(SITE, "A"))),
      b.assignmentId,
    );
  });

  it("opens nothing that was locked or passed since the list was drawn", async () => {
    const a = lab("A");
    const b = lab("B");
    const one = lesson("1", [a]);
    const two = lesson("2", [b]);
    const drawn = [outline("c1", one, two)];
    const last = opened("c1", one.id, a);
    const locked = [outline("c1", { ...one, locked: true, labs: [] }, two)];
    assert.equal(await titleOf(build(drawn, last, locked)), b.assignmentId);
    const passed = [
      outline("c1", { ...one, labs: [{ ...a, done: true }] }, two),
    ];
    assert.equal(await titleOf(build(drawn, last, passed)), b.assignmentId);
    const all = [outline("c1", { ...one, locked: true, labs: [] })];
    assert.equal(await titleOf(build(drawn, last, all)), undefined);
  });

  it("opens nothing across an account switch, signed out, or when a read fails", async () => {
    const a = lab("A");
    const t = build([outline("c1", lesson("1", [a]))]);
    t.switchOnRead("B");
    assert.equal(await t.c.click(SITE), undefined);
    t.signIn(undefined);
    assert.equal(await t.c.click(SITE), undefined);
    for (const failing of ["bar", "outline"] as const) {
      const c = createContinue({
        who: async () => "A",
        last: () => undefined,
        bar: async () => {
          if (failing === "bar") throw new Error("offline");
          return barOf([outline("c1", lesson("1", [a]))]);
        },
        complete: () => true,
        outline: async () => {
          throw new Error("offline");
        },
      });
      assert.equal(await c.click(SITE), undefined);
    }
  });

  it("reads the last course itself when the list could not load it", async () => {
    const a = lab("A");
    const b = lab("B");
    const one = lesson("1", [a, b]);
    const other = outline("c2", lesson("2", [lab("Z")]));
    const own = outline("c1", one);
    const t = build([other], opened("c1", one.id, b), [own, other], false);
    assert.equal(await titleOf(t), b.assignmentId);
  });

  it("goes nowhere else when that course cannot be read, and says so", async () => {
    const a = lab("A");
    const one = lesson("1", [a]);
    for (const other of [lab("Z"), lab("Z", true)]) {
      const drawn = [outline("c2", lesson("2", [other]))];
      const t = build(drawn, opened("c1", one.id, a), drawn, false);
      assert.equal(await t.c.click(SITE), undefined);
      assert.equal(
        await t.c.nothingWords(SITE),
        "Could not load the course you were on. Try again.",
      );
    }
  });

  it("never says nothing is left while a course is missing", async () => {
    const drawn = [outline("c1", lesson("1", [lab("A", true)]))];
    const t = build(drawn, undefined, drawn, false);
    assert.equal(
      await t.c.nothingWords(SITE),
      "Choose a lab in the list on the left.",
    );
  });

  it("says what is left when a click found nothing", async () => {
    const a = lab("A");
    const passed = lab("A", true);
    const web = { ...lab("Web"), kind: "web" };
    const choose = "Choose a lab in the list on the left.";
    const left = "There is nothing left to continue.";
    const words = (drawn: EditorOutline[]) => build(drawn).c.nothingWords(SITE);
    assert.equal(await words([]), choose);
    assert.equal(await words([outline("c1", lesson("1", [a]))]), choose);
    assert.equal(
      await words([outline("c1", lesson("1", [passed, web]))]),
      left,
    );
    const out = build([]);
    assert.equal(await out.c.nothingWords(undefined), "Sign in first.");
    out.signIn(undefined);
    assert.equal(await out.c.nothingWords(SITE), "Sign in first.");
  });
});

describe("remembering the opened item", () => {
  const item = {
    kind: "notes" as const,
    courseId: "c",
    lessonId: "l",
    title: "T",
  };
  it("stores it for the account that opened it", async () => {
    const stored: string[] = [];
    const remember = createRemember({
      who: async () => "A",
      set: async (_s, acc) => void stored.push(acc),
    });
    await remember("s", "A", item);
    assert.deepEqual(stored, ["A"]);
  });
  it("stores nothing when the account changed during the open", async () => {
    const stored: string[] = [];
    const remember = createRemember({
      who: async () => "B",
      set: async (_s, acc) => void stored.push(acc),
    });
    await remember("s", "A", item);
    assert.deepEqual(stored, []);
  });
});
