import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError, WrongAccountError } from "../api.ts";
import { labLocations } from "../lab-layout.ts";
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

describe("reading with a saved copy", () => {
  it("an online read of courses and outline is written for that account", async () => {
    const saved = memory();
    const model = setup({ saved, outline: () => outlineOf([lesson()]) });
    await model.courses(SITE);
    await model.outline(SITE, course.id);
    assert.deepEqual(saved.kept.get(`c|a|${SITE}`), [course]);
    assert.ok(saved.kept.get(`o|a|${SITE}|${course.id}`));
  });

  it("a network error gives the saved courses and outline, and asks again next time", async () => {
    const saved = memory();
    const online = setup({ saved, outline: () => outlineOf([lesson()]) });
    await online.courses(SITE);
    await online.outline(SITE, course.id);
    let down = true;
    const fresh = outlineOf([lesson({ done: true })]);
    const model = setup({
      saved,
      error: () => (down ? new ApiError(0, "offline") : undefined),
      outline: () => fresh,
    });
    assert.equal((await model.courses(SITE))[0]!.title, "Node");
    assert.equal(
      (await model.outline(SITE, course.id)).sections[0]!.title,
      "Basics",
    );
    down = false;
    assert.deepEqual(await model.outline(SITE, course.id), fresh);
  });

  it("a read that failed at the start is asked once more when the live stream opens, before it or after", async () => {
    for (const status of [0, 429, 500, 403])
      for (const streamFirst of [true, false]) {
        const model = setup({
          saved: memory(),
          error: () => new ApiError(status, "no"),
        });
        let draws = 0;
        model.onDidChange(() => draws++);
        if (streamFirst) model.streamUp(false);
        await assert.rejects(model.courses(SITE));
        if (!streamFirst) model.streamUp(false);
        assert.equal(draws, status === 403 ? 0 : 1, `${status}`);
        await assert.rejects(model.courses(SITE)); // failing still: no loop
        assert.equal(draws, status === 403 ? 0 : 1);
      }
  });

  it("the first stream after a good start reads nothing again; one after a gap does", async () => {
    const model = setup({ saved: memory() });
    let draws = 0;
    model.onDidChange(() => draws++);
    await model.courses(SITE);
    model.streamUp(false);
    assert.equal(draws, 0);
    model.streamUp(true);
    assert.equal(draws, 1);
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

  it("a saved outline is not given to an account that signed in while it was read", async () => {
    const saved = memory();
    let account = "a";
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([lesson()]));
    const read = saved.readOutline;
    saved.readOutline = async (a, s, c) => {
      account = "b";
      return read(a, s, c);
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
      () => model.courses(SITE),
      { courses: [...listOf(0).courses, left] },
      listOf(1),
    );
    assert.deepEqual(await model.courses(SITE), listOf(1).courses);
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
    assert.deepEqual(
      (await model.outline(SITE, course.id)).sections[0]!.lessons.map(
        (l) => l.done,
      ),
      [true, true],
    );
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
    assert.equal((await model.courses(SITE))[0]!.title, "Node");
  });

  for (const status of [403, 401])
    it(`a ${status} is passed on, never answered from the saved copy`, async () => {
      const saved = memory();
      saved.kept.set(`c|a|${SITE}`, [course]);
      const model = setup({ saved, error: () => new ApiError(status, "no") });
      await assert.rejects(
        model.courses(SITE),
        (e: unknown) => e instanceof ApiError && e.status === status,
      );
    });

  it("a 404 on the outline is passed on, never answered with the saved outline", async () => {
    const saved = memory();
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([lesson()]));
    const model = setup({ saved, error: () => new ApiError(404, "gone") });
    await assert.rejects(model.outline(SITE, course.id), ApiError);
  });

  it("the saved outline had the lesson open; the online read says locked: the copy is rewritten and its labs leave it", async () => {
    const saved = memory();
    const open = lesson({ id: "11111111-1111-4111-8111-111111111111" });
    saved.kept.set(`o|a|${SITE}|${course.id}`, outlineOf([open]));
    const model = setup({
      saved,
      outline: () =>
        outlineOf([{ ...open, locked: true, lockReason: "not_in_access" }]),
    });
    await model.outline(SITE, course.id);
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
    let switching = true;
    const model = setup({
      saved,
      who: () => account,
      outline: () => {
        if (switching) account = "b"; // B signs in while A's reply is on the way
        return outlineOf([lesson()]);
      },
    });
    await assert.rejects(model.outline(SITE, course.id), WrongAccountError);
    assert.equal(saved.kept.has(`o|a|${SITE}|${course.id}`), false);
    assert.equal(saved.kept.has(`o|b|${SITE}|${course.id}`), false);
    // B asks for itself later: nothing of A's was cached.
    switching = false;
    await model.outline(SITE, course.id);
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
    await assert.rejects(model.courses(SITE), WrongAccountError);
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
    await assert.rejects(model.courses(SITE), WrongAccountError);
    account = "a";
    await assert.rejects(model.outline(SITE, course.id), WrongAccountError);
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

describe("reading less and waiting less", () => {
  /** A site whose replies the test sends by hand. */
  function held(saved: SavedOutlines) {
    const replies: ((v: unknown) => void)[] = [];
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      saved,
      who: async () => "a",
      api: {
        get: (_s: string, _p: string, schema: z.ZodType) =>
          new Promise((done) => replies.push((v) => done(schema.parse(v)))),
      },
    } as never);
    const settle = () => new Promise((r) => setImmediate(r));
    return { model, replies, settle };
  }

  it("a read made old by a refresh joins the one already on its way, list and outline", async () => {
    const t = held(memory());
    for (const [read, answer] of [
      [() => t.model.outline(SITE, course.id), outlineOf([lesson()])],
      [() => t.model.courses(SITE), { courses: [course] }],
    ] as const) {
      t.replies.length = 0;
      const first = read();
      await t.settle();
      t.model.refresh(course.id);
      const second = read();
      await t.settle();
      t.replies[0]!(answer);
      await t.settle();
      assert.equal(t.replies.length, 2);
      t.replies[1]!(answer);
      assert.deepEqual(await first, await second);
    }
  });

  it("another course's refresh never leaves a read waiting on itself", async () => {
    const t = held(memory());
    const first = t.model.outline(SITE, course.id);
    await t.settle();
    t.model.refresh(id());
    t.replies[0]!(outlineOf([lesson()]));
    await t.settle();
    assert.equal(t.replies.length, 2);
    t.replies[1]!(outlineOf([lesson()]));
    await first;
  });

  it("gives the list and outlines without waiting for the disk, but a download waits", async () => {
    const saved = memory();
    let written = () => {};
    const slow = () => new Promise<void>((done) => (written = done));
    saved.writeCourses = slow;
    saved.writeOutline = slow;
    const model = setup({ saved, outline: () => outlineOf([lesson()]) });
    await model.courses(SITE);
    await model.outline(SITE, course.id);
    let done = false;
    const download = model
      .outline(SITE, course.id, true, true)
      .then(() => (done = true));
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(done, false);
    written();
    await download;
  });

  it("knows the list from memory or its saved copy, and only for who is signed in", async () => {
    const saved = memory();
    saved.kept.set(`c|a|${SITE}`, [course]);
    const offline = () => new Error("must not be asked");
    const of = (who: string | undefined) =>
      setup({ saved, error: offline, who: () => who }).cachedCourses(SITE);
    assert.deepEqual(await of("a"), [course]);
    assert.equal(await of("b"), undefined);
    assert.equal(await of(undefined), undefined);
    const online = setup({ saved: memory() });
    await online.courses(SITE);
    assert.deepEqual(await online.cachedCourses(SITE), [course]);
  });
});
