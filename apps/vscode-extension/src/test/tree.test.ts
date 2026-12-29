import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError, WrongAccountError } from "../api.ts";
import { FLAVOUR } from "../flavour.ts";
import { createTreeModel, lockMessage } from "../tree-model.ts";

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
  ...over,
});

function setup(
  opts: {
    courses?: unknown;
    lessons?: ReturnType<typeof lesson>[];
    signedIn?: boolean;
    who?: () => string;
  } = {},
) {
  const calls: string[] = [];
  const sectionId = id();
  const outline = () => ({
    course,
    sections: [
      { id: sectionId, title: "Basics", lessons: opts.lessons ?? [lesson()] },
    ],
  });
  const model = createTreeModel({
    sites: { active: () => SITE },
    tokens: {
      get: async () =>
        opts.signedIn === false
          ? undefined
          : { token: "t", tokenId: "i", userName: "Asha" },
    },
    api: {
      get: async (_site: string, path: string, schema: z.ZodType) => {
        calls.push(path);
        if (path.endsWith("/outline")) return schema.parse(outline());
        return schema.parse(opts.courses ?? { courses: [course] });
      },
    },
    who: opts.who && (async () => opts.who!()),
  } as never);
  return { model, calls };
}

describe("the courses and outlines as read", () => {
  it("the view description names the user and, for a build that opens any site, the site", async () => {
    const { model } = setup();
    // Tests run with the VeoLMS flavour, which has no fixed site.
    assert.equal(FLAVOUR.fixedSite, null);
    assert.equal(await model.viewDescription(), "Asha on learn.example.com");
  });

  it("has no description when nobody is signed in, and asks the server nothing", async () => {
    const { model, calls } = setup({ signedIn: false });
    assert.equal(await model.viewDescription(), undefined);
    assert.equal(calls.length, 0);
  });

  it("an unknown lock reason gets a generic message", () => {
    assert.match(lockMessage("something_new"), /locked/i);
    assert.match(lockMessage(null), /locked/i);
  });

  it("refresh(courseId) reads that outline again and tells the listener; the list too", async () => {
    const { model, calls } = setup();
    let changes = 0;
    model.onDidChange(() => changes++);
    const draw = async () => {
      await model.courses(SITE);
      await model.outline(SITE, course.id);
    };
    await draw();
    await draw();
    assert.equal(calls.length, 2);
    assert.equal(changes, 0);
    model.refresh(course.id);
    assert.equal(changes, 1);
    await draw();
    assert.equal(calls.filter((c) => c.endsWith("/outline")).length, 2);
    // A course may be new, or gone.
    assert.equal(calls.filter((c) => c === "/editor/courses").length, 2);
  });

  it("tells the listener when a fresh read brings a newer outline", async () => {
    const one = lesson();
    const lessons = [one];
    const { model } = setup({ lessons });
    let changes = 0;
    model.onDidChange(() => changes++);
    await model.outline(SITE, course.id);
    await model.outline(SITE, course.id, true);
    assert.equal(changes, 0);
    lessons[0] = { ...one, done: true };
    await model.outline(SITE, course.id, true);
    assert.equal(changes, 1);
  });
});

describe("the course list", () => {
  it("is read once and remembered", async () => {
    const { model, calls } = setup();
    assert.deepEqual(await model.courses(SITE), [course]);
    await model.courses(SITE);
    assert.deepEqual(calls, ["/editor/courses"]);
  });

  const offline = (who: () => string, get: () => unknown) => {
    const asked: string[] = [];
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      api: { get: async () => get() },
      who: async () => who(),
      saved: {
        readCourses: async (account: string) => {
          asked.push(account);
          return account === "alice" ? [course] : undefined;
        },
        writeCourses: async () => {},
      },
    } as never);
    return { model, asked };
  };
  const unreachable = () => {
    throw new ApiError(0, "Could not reach");
  };

  it("offline, reads only the signed-in account's own saved list", async () => {
    const alice = offline(() => "alice", unreachable);
    assert.deepEqual(await alice.model.courses(SITE), [course]);
    const bob = offline(() => "bob", unreachable);
    await assert.rejects(bob.model.courses(SITE), ApiError);
    assert.deepEqual(bob.asked, ["bob"]);
  });

  it("drops a list that arrives after the account changed", async () => {
    let account = "alice";
    const { model, asked } = offline(
      () => account,
      () => {
        account = "bob";
        return { courses: [course] };
      },
    );
    await assert.rejects(model.courses(SITE), WrongAccountError);
    assert.deepEqual(asked, []);
  });
});

describe("cachedOutline", () => {
  it("asks no one before the outline is known, and returns it after", async () => {
    const { model, calls } = setup();
    assert.equal(await model.cachedOutline(SITE, course.id), undefined);
    assert.equal(calls.length, 0);
    await model.outline(SITE, course.id);
    assert.ok(await model.cachedOutline(SITE, course.id));
  });
});

describe("the outline when it must come from the site", () => {
  it("refuses a saved copy, and reads the site otherwise", async () => {
    const outline = { course, sections: [] };
    let offline = true;
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      api: {
        get: async (_s: string, _p: string, schema: z.ZodType) => {
          if (offline) throw new ApiError(0, "Could not reach");
          return schema.parse(outline);
        },
      },
      saved: {
        readCourses: async () => undefined,
        readOutline: async () => outline,
        writeOutline: async () => {},
        writeProgress: async () => {},
      },
      who: async () => "alice",
    } as never);
    assert.deepEqual(await model.outline(SITE, course.id, true), outline);
    await assert.rejects(
      model.outline(SITE, course.id, true, true),
      (e: unknown) => e instanceof ApiError && e.status === 0,
    );
    offline = false;
    assert.deepEqual(await model.outline(SITE, course.id, true, true), outline);
  });
});
