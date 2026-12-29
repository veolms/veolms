import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError, WrongAccountError } from "../api.ts";
import { labLocations } from "../lab-layout.ts";
import { createContinue } from "../last-opened.ts";
import type { SavedOutlines } from "../saved-outline.ts";
import { createTreeModel } from "../tree-model.ts";

const SITE = "https://learn.example.com";
const id = () => crypto.randomUUID();
const course = { id: id(), title: "Node", slug: "node" };
const lesson = (over: Record<string, unknown> = {}) => ({
  id: id(),
  title: "Intro",
  slug: "1",
  locked: false,
  lockReason: null,
  done: false,
  hasNotes: false,
  quizAssignmentId: null,
  labs: [{ assignmentId: id(), title: "Lab", kind: "function", done: false }],
  ...over,
});
const outlineOf = (lessons: unknown[]) => ({
  course,
  sections: [{ id: id(), title: "Basics", lessons }],
});

function memory(): SavedOutlines & { kept: Map<string, unknown> } {
  const kept = new Map<string, unknown>();
  return {
    kept,
    readCourses: async (a, s) => kept.get(`c|${a}|${s}`) as never,
    writeCourses: async (a, s, v) => void kept.set(`c|${a}|${s}`, v),
    readOutline: async (a, s, c) => kept.get(`o|${a}|${s}|${c}`) as never,
    writeOutline: async (a, s, c, v) => void kept.set(`o|${a}|${s}|${c}`, v),
    writeProgress: async (a, s, c, progress) => {
      const list = kept.get(`c|${a}|${s}`) as
        { id: string; progress?: unknown }[] | undefined;
      if (list)
        kept.set(
          `c|${a}|${s}`,
          list.map((row) =>
            row.id === c && row.progress ? { ...row, progress } : row,
          ),
        );
    },
  };
}

function setup(opts: {
  saved: SavedOutlines;
  outline?: () => unknown;
  error?: () => unknown;
  who?: () => string | undefined;
}) {
  const model = createTreeModel({
    sites: { active: () => SITE },
    tokens: { get: async () => ({ token: "t", tokenId: "i", userName: "A" }) },
    saved: opts.saved,
    who: async () => (opts.who ? opts.who() : "a"),
    api: {
      get: async (_s: string, path: string, schema: z.ZodType) => {
        const err = opts.error?.();
        if (err) throw err;
        return schema.parse(
          path.endsWith("/outline") ? opts.outline!() : { courses: [course] },
        );
      },
    },
  } as never);
  return model;
}

const labels = async (model: ReturnType<typeof setup>) => {
  const [c] = await model.children(undefined);
  return {
    first: model.describe(c!),
    c: c!,
    kids: c ? await model.children(c) : [],
  };
};

describe("tree with a saved copy", () => {
  it("an online read of courses and outline is written for that account", async () => {
    const saved = memory();
    const model = setup({ saved, outline: () => outlineOf([lesson()]) });
    const { c } = await labels(model);
    assert.deepEqual(saved.kept.get(`c|a|${SITE}`), [course]);
    await model.children(c);
    assert.ok(saved.kept.get(`o|a|${SITE}|${course.id}`));
  });

  it("a network error shows the saved courses and sections, and asks again next time", async () => {
    const saved = memory();
    await setup({ saved, outline: () => outlineOf([lesson()]) }).children(
      (
        await setup({ saved, outline: () => outlineOf([lesson()]) }).children(
          undefined,
        )
      )[0],
    );
    let down = true;
    const model = setup({
      saved,
      error: () => (down ? new ApiError(0, "offline") : undefined),
      outline: () => outlineOf([lesson()]),
    });
    const [c] = await model.children(undefined);
    assert.equal(model.describe(c!).label, "Node");
    const [s] = await model.children(c!);
    assert.equal(model.describe(s!).label, "Basics");
    down = false;
    model.refresh();
    const [c2] = await model.children(undefined);
    assert.equal(model.describe(c2!).label, "Node");
  });

  it("opening a course keeps the saved list's percent over an older saved outline's", async () => {
    const saved = memory();
    saved.kept.set(`c|a|${SITE}`, [
      { ...course, progress: { done: 3, total: 4 } },
    ]);
    saved.kept.set(
      `o|a|${SITE}|${course.id}`,
      outlineOf([lesson({ done: true }), lesson(), lesson(), lesson()]),
    );
    const model = setup({ saved, error: () => new ApiError(0, "offline") });
    const { c, kids } = await labels(model);
    assert.equal(kids[0]!.kind, "section");
    assert.equal(model.describe(c).description, "75%");
  });

  it("a saved outline read before any row is drawn does not replace the saved list's percent", async () => {
    const saved = memory();
    saved.kept.set(`c|a|${SITE}`, [
      { ...course, progress: { done: 3, total: 4 } },
    ]);
    saved.kept.set(
      `o|a|${SITE}|${course.id}`,
      outlineOf([lesson({ done: true }), lesson(), lesson(), lesson()]),
    );
    const model = setup({ saved, error: () => new ApiError(0, "offline") });
    await model.outline(SITE, course.id);
    const [c] = await model.children(undefined);
    assert.equal(model.describe(c!).description, "75%");
  });

  it("a saved outline still opens when the saved list cannot be read", async () => {
    const saved = memory();
    const kept = outlineOf([lesson({ done: true }), lesson()]);
    saved.kept.set(`o|a|${SITE}|${course.id}`, kept);
    saved.readCourses = async () => {
      throw new Error("EPERM");
    };
    const model = setup({ saved, error: () => new ApiError(0, "offline") });
    assert.deepEqual(await model.outline(SITE, course.id), kept);
  });

  it("lessons finished while the list was hidden are in the saved percent after an offline restart", async () => {
    const saved = memory();
    saved.kept.set(`c|a|${SITE}`, [
      { ...course, progress: { done: 1, total: 4 } },
    ]);
    const done = lesson({ done: true });
    await setup({
      saved,
      outline: () => outlineOf([done, done, done, lesson()]),
    }).outline(SITE, course.id);

    const model = setup({ saved, error: () => new ApiError(0, "offline") });
    const [c] = await model.children(undefined);
    assert.equal(model.describe(c!).description, "75%");
    await model.children(c!);
    assert.equal(model.describe(c!).description, "75%");
  });

  /** A model whose requests wait until the test answers them, in the order asked. */
  function waiting(saved: SavedOutlines) {
    const replies: ((body: unknown) => void)[] = [];
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      saved,
      who: async () => "a",
      api: {
        get: async (_s: string, _p: string, schema: z.ZodType) =>
          schema.parse(await new Promise((done) => replies.push(done))),
      },
    } as never);
    const settle = () => new Promise((done) => setImmediate(done));
    return { model, replies, settle };
  }
  const listOf = (done: number) => ({
    courses: [{ ...course, progress: { done, total: 2 } }],
  });

  it("of a list and an outline on the way together, the one asked for last gives the percent", async () => {
    const lessons = (done: number) =>
      outlineOf([lesson({ done: done > 0 }), lesson({ done: done > 1 })]);
    for (const listLast of [true, false]) {
      const saved = memory();
      const { model, replies, settle } = waiting(saved);
      const reads = [
        () => model.outline(SITE, course.id),
        () => model.children(undefined),
      ];
      if (!listLast) reads.reverse();
      const older = reads[0]!();
      await settle();
      const newer = reads[1]!();
      await settle();
      replies[1]!(listLast ? listOf(1) : lessons(1));
      await newer;
      replies[0]!(listLast ? lessons(0) : listOf(0));
      await older;
      const [c] = await model.children(undefined);
      assert.equal(model.describe(c!).description, "50%");
      assert.deepEqual(saved.kept.get(`c|a|${SITE}`), listOf(1).courses);
    }
  });

  it("an outline asked for first but answered last does not put older lessons back", async () => {
    const saved = memory();
    const { model, replies, settle } = waiting(saved);
    const one = lesson();
    const newest = outlineOf([{ ...one, done: true }]);
    const first = model.outline(SITE, course.id);
    await settle();
    const second = model.outline(SITE, course.id, true);
    await settle();
    replies[1]!(newest);
    await second;
    replies[0]!(outlineOf([one]));
    const done = (o: unknown) =>
      (o as typeof newest).sections[0]!.lessons.map(
        (l) => (l as { done: boolean }).done,
      );
    assert.deepEqual(done(await first), [true]);
    assert.deepEqual(done(await model.outline(SITE, course.id)), [true]);
    assert.deepEqual(done(saved.kept.get(`o|a|${SITE}|${course.id}`)), [true]);
  });

  it("an outline that fails after a newer one arrived gives the newer one, not the saved copy", async () => {
    const saved = memory();
    const one = lesson();
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([one]));
    saved.writeOutline = async () => {
      throw new Error("disk full");
    };
    let fail = (_: unknown) => {};
    let calls = 0;
    const model = createTreeModel({
      sites: { active: () => SITE },
      saved,
      who: async () => "a",
      api: {
        get: (_s: string, _p: string, schema: z.ZodType) =>
          calls++ === 0
            ? new Promise((_, reject) => (fail = reject))
            : Promise.resolve(
                schema.parse(outlineOf([{ ...one, done: true }])),
              ),
      },
    } as never);
    const first = model.outline(SITE, course.id);
    await new Promise((r) => setTimeout(r, 5));
    await model.outline(SITE, course.id, true);
    fail(new ApiError(0, "offline"));
    assert.equal((await first).sections[0]!.lessons[0]!.done, true);
  });

  it("an outline that fails with no saved copy gives the newer one that arrived meanwhile", async () => {
    const one = lesson();
    let fail = (_: unknown) => {};
    let calls = 0;
    const model = createTreeModel({
      sites: { active: () => SITE },
      who: async () => "a",
      api: {
        get: (_s: string, _p: string, schema: z.ZodType) =>
          calls++ === 0
            ? new Promise((_, reject) => (fail = reject))
            : Promise.resolve(
                schema.parse(outlineOf([{ ...one, done: true }])),
              ),
      },
    } as never);
    const first = model.outline(SITE, course.id);
    await new Promise((r) => setTimeout(r, 5));
    await model.outline(SITE, course.id, true);
    fail(new ApiError(0, "offline"));
    assert.equal((await first).sections[0]!.lessons[0]!.done, true);
  });

  it("a saved outline is not given to an account that signed in while the saved list was read", async () => {
    const saved = memory();
    let account = "a";
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([lesson()]));
    saved.readCourses = async () => {
      account = "b";
      return undefined;
    };
    const model = setup({
      saved,
      who: () => account,
      error: () => new ApiError(0, "offline"),
    });
    await assert.rejects(model.outline(SITE, course.id), WrongAccountError);
  });

  it("a reply asked for before a refresh never replaces the newer one", async () => {
    const saved = memory();
    const { model, replies, settle } = waiting(saved);
    const twice = async (
      read: () => Promise<unknown>,
      older: unknown,
      newer: unknown,
    ) => {
      replies.length = 0;
      const first = read();
      await settle();
      model.refresh(course.id);
      const second = read();
      await settle();
      assert.equal(replies.length, 2);
      replies[1]!(newer);
      await second;
      replies[0]!(older);
      await first;
    };
    // The older list still names a course the learner has left.
    const left = { id: id(), title: "Git", slug: "git" };
    await twice(
      () => model.children(undefined),
      { courses: [...listOf(0).courses, left] },
      listOf(1),
    );
    const [c] = await model.children(undefined);
    assert.equal(model.describe(c!).description, "50%");
    assert.deepEqual(saved.kept.get(`c|a|${SITE}`), listOf(1).courses);

    const lessons = [lesson(), lesson()];
    const newer = outlineOf([
      { ...lessons[0], done: true },
      { ...lessons[1], done: true },
    ]);
    await twice(
      () => model.outline(SITE, course.id),
      outlineOf(lessons),
      newer,
    );
    assert.equal(model.describe(c!).description, "100%");
    const kept = saved.kept.get(`o|a|${SITE}|${course.id}`) as typeof newer;
    assert.equal(
      (kept.sections[0]!.lessons[0] as { done: boolean }).done,
      true,
    );
  });

  it("a server error (500) also falls back", async () => {
    const saved = memory();
    saved.kept.set(`c|a|${SITE}`, [course]);
    const model = setup({ saved, error: () => new ApiError(503, "down") });
    const [c] = await model.children(undefined);
    assert.equal(model.describe(c!).label, "Node");
  });

  for (const [status, text] of [
    [403, /do not have access/i],
    [401, /sign in/i],
  ] as const)
    it(`a ${status} shows its message, never the saved copy`, async () => {
      const saved = memory();
      saved.kept.set(`c|a|${SITE}`, [course]);
      const model = setup({ saved, error: () => new ApiError(status, "no") });
      const kids = await model.children(undefined);
      assert.equal(kids.length, 1);
      assert.equal(kids[0]!.kind, "message");
      assert.match(model.describe(kids[0]!).label, text);
    });

  it("a 404 on the outline shows a message, never the saved outline", async () => {
    const saved = memory();
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([lesson()]));
    let fail = false;
    const model = setup({
      saved,
      error: () => (fail ? new ApiError(404, "gone") : undefined),
      outline: () => outlineOf([lesson()]),
    });
    const [c] = await model.children(undefined);
    fail = true;
    const kids = await model.children(c!);
    assert.equal(kids[0]!.kind, "message");
  });

  it("the saved outline had the lesson open; the online read says locked: the copy is rewritten and its labs leave the list", async () => {
    const saved = memory();
    const open = lesson({ id: "11111111-1111-4111-8111-111111111111" });
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([open]));
    const model = setup({
      saved,
      outline: () =>
        outlineOf([{ ...open, locked: true, lockReason: "not_in_access" }]),
    });
    const [c] = await model.children(undefined);
    await model.children(c!);
    const copy = saved.kept.get(`o|a|${SITE}|${course.id}`) as ReturnType<
      typeof outlineOf
    >;
    assert.equal(
      (copy.sections[0]!.lessons[0] as { locked: boolean }).locked,
      true,
    );
    assert.equal(labLocations(copy as never).size, 0);
  });

  it("a reply that arrives after the account changed is not saved, shown or cached", async () => {
    const saved = memory();
    let account = "a";
    const model = setup({
      saved,
      who: () => account,
      outline: () => {
        account = "b"; // B signs in while A's reply is on the way
        return outlineOf([lesson()]);
      },
    });
    // courses reply: switch happens in the outline call below, so first load courses as A.
    const [c] = await model.children(undefined);
    const kids = await model.children(c!);
    assert.equal(kids[0]!.kind, "message");
    assert.equal(saved.kept.has(`o|a|${SITE}|${course.id}`), false);
    assert.equal(saved.kept.has(`o|b|${SITE}|${course.id}`), false);
    // B asks for itself later: nothing of A's was cached.
    const again = await model.children(c!);
    assert.equal(again[0]!.kind, "section");
    assert.ok(saved.kept.has(`o|b|${SITE}|${course.id}`));
  });

  it("a course list reply that arrives after the account changed is dropped", async () => {
    const saved = memory();
    let account = "a";
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      saved,
      who: async () => account,
      api: {
        get: async (_s: string, _p: string, schema: z.ZodType) => {
          account = "b";
          return schema.parse({ courses: [course] });
        },
      },
    } as never);
    const kids = await model.children(undefined);
    assert.equal(kids[0]!.kind, "message");
    assert.equal(saved.kept.size, 0);
  });

  it("a network failure after the account changed shows no saved copy of the old account", async () => {
    const saved = memory();
    saved.kept.set(`c|a|${SITE}`, [course]);
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([lesson()]));
    let account = "a";
    let fail = false;
    const model = setup({
      saved,
      who: () => account,
      outline: () => outlineOf([lesson()]),
      error: () => {
        if (!fail) return undefined;
        account = "b"; // B signs in while the request is in flight, then it fails
        return new ApiError(0, "offline");
      },
    });
    fail = true;
    const shown = await model.children(undefined);
    assert.equal(shown[0]!.kind, "message");
    // outline path: load the course row while up, then fail
    account = "a";
    fail = false;
    model.refresh();
    const [row] = await model.children(undefined);
    model.refresh(course.id);
    account = "a";
    fail = true;
    const kids = await model.children(row!);
    assert.equal(kids[0]!.kind, "message");
  });
});

describe("offline, the list and its first row", () => {
  it("one draw asks the server for the course list once", async () => {
    const saved = memory();
    saved.kept.set(`c|a|${SITE}`, [course]);
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([lesson()]));
    let asked = 0;
    const continuing = createContinue({
      who: async () => "a",
      last: () => undefined,
      onlyCourse: (site) => model.onlyCourse(site),
      cachedOutline: (site, id) => model.cachedOutline(site, id),
      outline: (site, id, fresh) => model.outline(site, id, fresh),
      quizPassed: async () => undefined,
    });
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      saved,
      who: async () => "a",
      continueRow: (site: string, only?: string) => continuing.row(site, only),
      api: {
        get: async (_s: string, path: string) => {
          if (path === "/editor/courses") asked++;
          throw new ApiError(0, "offline");
        },
      },
    } as never);
    const [first] = await model.children(undefined);
    assert.equal(model.describe(first!).label, "Start: Lab");
    assert.equal(asked, 1);
    await model.children(undefined);
    assert.equal(asked, 2);
  });
});

describe("an outline the site answered with", () => {
  it("is told to the listener; a saved copy is not", async () => {
    const saved = memory();
    const told: unknown[] = [];
    let down = false;
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      saved,
      who: async () => "a",
      loaded: (outline: unknown) => void told.push(outline),
      api: {
        get: async (_s: string, _p: string, schema: z.ZodType) => {
          if (down) throw new ApiError(0, "offline");
          return schema.parse(outlineOf([lesson()]));
        },
      },
    } as never);
    await model.outline(SITE, course.id);
    assert.equal(told.length, 1);
    down = true;
    await model.outline(SITE, course.id, true);
    assert.equal(told.length, 1);
  });
});
