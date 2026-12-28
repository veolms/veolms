import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorOutlineSchema, type EditorOutline } from "@veolms/contracts";

import {
  continueAtClick,
  createContinue,
  createRemember,
  continueTarget,
  createLastOpened,
} from "../last-opened.ts";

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
    assert.equal(continueTarget(last, undefined), undefined);
  });
  it("before anything was opened, gives the first unfinished unlocked lab", () => {
    const shut = lesson("0", [lab("Shut")], { locked: true });
    const one = lesson("1", [lab("Done", true), lab("Add two numbers")]);
    const two = lesson("2", [lab("Z")]);
    assert.equal(
      continueTarget(undefined, outlineOf(shut, one, two))?.title,
      "Add two numbers",
    );
    const allDone = outlineOf(lesson("1", [lab("A", true)]));
    assert.equal(continueTarget(undefined, allDone), undefined);
    assert.equal(continueTarget(undefined, undefined), undefined);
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

describe("continueAtClick and createContinue", () => {
  const SITE = "https://lms.test";
  const setup = () => {
    const a = lab("A");
    const l = lesson("1", [a]);
    const o = outlineOf(l);
    const last = {
      kind: "lab" as const,
      courseId: o.course.id,
      lessonId: l.id,
      assignmentId: a.assignmentId,
      title: "A",
      at: 1,
    };
    return { a, l, o, last };
  };
  it("a lab continues with openLab and its args", () => {
    const { a, l, o, last } = setup();
    assert.deepEqual(continueAtClick(last, o, undefined, SITE), {
      command: "openLab",
      args: {
        site: SITE,
        courseId: o.course.id,
        lessonId: l.id,
        assignmentId: a.assignmentId,
      },
    });
  });
  it("a quiz and notes use their own commands", () => {
    const { l, o, last } = setup();
    const quiz = continueAtClick(
      { ...last, kind: "quiz", assignmentId: l.quizAssignmentId },
      o,
      false,
      SITE,
    );
    assert.equal(quiz?.command, "openQuiz");
    assert.deepEqual(quiz?.args, {
      site: SITE,
      courseId: o.course.id,
      lessonId: l.id,
      kind: "quiz",
      quizAssignmentId: l.quizAssignmentId,
    });
    const notes = continueAtClick(
      { ...last, kind: "notes" },
      o,
      undefined,
      SITE,
    );
    assert.equal(notes?.command, "openNotes");
    assert.equal((notes?.args as { kind: string }).kind, "notes");
  });
  it("the lesson locked between render and click opens nothing", () => {
    const { a, l, o, last } = setup();
    const locked = outlineOf({ ...l, locked: true, labs: [{ ...a }] });
    assert.equal(continueAtClick(last, locked, undefined, SITE), undefined);
  });
  it("nothing stored opens the first lab; no outline gives nothing", () => {
    const { a, o, last } = setup();
    const first = continueAtClick(undefined, o, undefined, SITE);
    assert.equal(first?.command, "openLab");
    assert.equal(
      (first?.args as { assignmentId: string }).assignmentId,
      a.assignmentId,
    );
    assert.equal(continueAtClick(last, undefined, undefined, SITE), undefined);
  });

  const build = (o: EditorOutline, last: ReturnType<typeof setup>["last"]) => {
    let account = "A";
    let switchTo: string | undefined;
    const asked: string[] = [];
    const c = createContinue({
      who: async () => account,
      last: (_s, acc) => (acc === "A" ? last : undefined),
      cachedOutline: async () => {
        asked.push("cached");
        if (switchTo) account = switchTo;
        return o;
      },
      outline: async (_s, _c, fresh) => {
        asked.push(fresh ? "fresh" : "read");
        if (switchTo) account = switchTo;
        return o;
      },
      quizPassed: async () => undefined,
      onlyCourse: async () => o.course.id,
    });
    return {
      c,
      asked,
      switchOnRead: (acc: string) => (switchTo = acc),
      signIn: (acc: string) => (account = acc),
    };
  };
  it("the row shows the title; the click re-reads the outline", async () => {
    const { o, last } = setup();
    const t = build(o, last);
    assert.deepEqual(await t.c.row(SITE), { title: "A", start: false });
    assert.equal((await t.c.click(SITE))?.command, "openLab");
    assert.ok(t.asked.includes("fresh"));
  });
  it("an account switch while reading shows and opens nothing", async () => {
    const { o, last } = setup();
    const t = build(o, last);
    t.switchOnRead("B");
    assert.equal(await t.c.row(SITE), undefined);
    // Signed back in, so the switch happens during the click's own read too.
    t.signIn("A");
    assert.equal(await t.c.click(SITE), undefined);
  });
  it("the row never asks the server; with nothing known it shows no row", async () => {
    const { last } = setup();
    let requests = 0;
    const c = createContinue({
      who: async () => "A",
      last: () => last,
      cachedOutline: async () => undefined,
      outline: async () => {
        requests++;
        throw new Error("no");
      },
      quizPassed: async () => {
        requests++;
        return undefined;
      },
      onlyCourse: async () => {
        requests++;
        return undefined;
      },
    });
    assert.equal(await c.row(SITE), undefined);
    assert.equal(requests, 0);
  });
  it("a read that fails gives nothing", async () => {
    const { last } = setup();
    const c = createContinue({
      who: async () => "A",
      last: () => last,
      cachedOutline: async () => {
        throw new Error("offline");
      },
      outline: async () => {
        throw new Error("offline");
      },
      quizPassed: async () => undefined,
      onlyCourse: async () => undefined,
    });
    assert.equal(await c.row(SITE), undefined);
  });

  /** A learner who has opened nothing yet: no saved outline either. */
  const first = (
    onlyCourse: () => Promise<string | undefined>,
    who: () => string = () => "A",
  ) => {
    const { o, a } = setup();
    const asked: string[] = [];
    const c = createContinue({
      who: async () => who(),
      last: () => undefined,
      cachedOutline: async () => undefined,
      outline: async (_s, courseId, fresh) => {
        asked.push(`${fresh ? "fresh" : "read"} ${courseId}`);
        return o;
      },
      quizPassed: async () => undefined,
      onlyCourse,
    });
    return { c, a, asked };
  };

  it("before anything was opened, offers to start the only course's first lab", async () => {
    const t = first(async () => "only");
    // The course list on screen hands the row its only course.
    assert.deepEqual(await t.c.row(SITE, "only"), { title: "A", start: true });
    assert.deepEqual(t.asked, ["read only"]);
    const action = await t.c.click(SITE);
    assert.equal(action?.command, "openLab");
    assert.equal(
      (action?.args as { assignmentId: string }).assignmentId,
      t.a.assignmentId,
    );
    assert.deepEqual(t.asked, ["read only", "fresh only"]);
  });

  it("the row never reads the course list itself", async () => {
    let lists = 0;
    const t = first(async () => {
      lists++;
      return "only";
    });
    assert.equal(await t.c.row(SITE), undefined);
    await t.c.row(SITE, "only");
    assert.equal(lists, 0);
  });

  it("with no single course, or a list that fails, reads and offers nothing", async () => {
    for (const onlyCourse of [
      async () => undefined,
      async () => {
        throw new Error("offline");
      },
    ]) {
      const t = first(onlyCourse);
      assert.equal(await t.c.row(SITE), undefined);
      assert.equal(await t.c.click(SITE), undefined);
      assert.deepEqual(t.asked, []);
    }
  });

  it("an account switch while finding the only course offers nothing", async () => {
    let account = "A";
    const t = first(
      async () => {
        account = "B";
        return "only";
      },
      () => account,
    );
    assert.equal(await t.c.row(SITE), undefined);
    account = "A";
    assert.equal(await t.c.click(SITE), undefined);
  });

  /** What Continue says when its click found nothing. */
  const words = (
    deps: {
      account?: string;
      last?: ReturnType<typeof setup>["last"];
      only?: string;
      outline?: () => Promise<EditorOutline>;
    },
    site: string | undefined = SITE,
  ) =>
    createContinue({
      who: async () => deps.account,
      last: () => deps.last,
      cachedOutline: async () => undefined,
      outline: deps.outline ?? (async () => setup().o),
      quizPassed: async () => undefined,
      onlyCourse: async () => deps.only,
    }).nothingWords(site);
  const course = (done: boolean) =>
    editorOutlineSchema.parse({
      course: { id: uuid(), title: "C", slug: "c" },
      sections: [
        { id: uuid(), title: "S", lessons: [lesson("a", [lab("A", done)])] },
      ],
    });

  it("with nobody signed in, asks to sign in", async () => {
    assert.equal(await words({}), "Sign in first.");
    assert.equal(await words({ account: "A" }, ""), "Sign in first.");
  });

  it("with nothing opened yet, points at the course list", async () => {
    const choose = "Choose a lesson in the course list.";
    assert.equal(await words({ account: "A" }), choose);
    const offline = async (): Promise<EditorOutline> => {
      throw new Error("offline");
    };
    assert.equal(
      await words({ account: "A", only: "c", outline: offline }),
      choose,
    );
    const open = async () => course(false);
    assert.equal(
      await words({ account: "A", only: "c", outline: open }),
      choose,
    );
  });

  it("with every lab done, still says there is nothing left", async () => {
    const left = "There is nothing left to continue.";
    assert.equal(await words({ account: "A", last: setup().last }), left);
    // Passed on the website: nothing was ever opened here.
    const done = async () => course(true);
    assert.equal(await words({ account: "A", only: "c", outline: done }), left);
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
