import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError } from "../api.ts";
import { FLAVOUR } from "../flavour.ts";
import { createTreeModel, lockMessage, type TreeNode } from "../tree-model.ts";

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
    fixedSite?: boolean;
    outlineError?: ApiError;
    continueRow?: () => Promise<{ title: string } | undefined>;
    sectionNote?: (site: string, sectionId: string) => string | undefined;
    sectionFailed?: (site: string, sectionId: string) => string[];
  } = {},
) {
  const calls: string[] = [];
  const outline = {
    course,
    sections: [
      { id: id(), title: "Basics", lessons: opts.lessons ?? [lesson()] },
    ],
  };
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
        if (path.endsWith("/outline")) {
          if (opts.outlineError) throw opts.outlineError;
          return schema.parse(outline);
        }
        return schema.parse(opts.courses ?? { courses: [course] });
      },
    },
    continueRow: opts.continueRow,
    sectionNote: opts.sectionNote,
    sectionFailed: opts.sectionFailed,
    fixedSite: opts.fixedSite ?? false,
  } as never);
  return { model, calls };
}

async function dig(model: ReturnType<typeof setup>["model"]) {
  const [courseNode] = await model.children(undefined);
  const [sectionNode] = await model.children(courseNode!);
  const lessonNodes = await model.children(sectionNode!);
  return {
    courseNode: courseNode!,
    sectionNode: sectionNode!,
    lessonNodes,
  };
}

const commandsOf = (
  nodes: TreeNode[],
  model: ReturnType<typeof setup>["model"],
) => nodes.map((n) => model.describe(n));

describe("tree model", () => {
  it("roots are the course rows, then sections and lessons; the user name is the view's description", async () => {
    const { model } = setup();
    const { courseNode, sectionNode, lessonNodes } = await dig(model);
    assert.equal(courseNode.kind, "course");
    assert.equal(model.describe(courseNode).label, "Node");
    assert.equal(model.describe(sectionNode).label, "Basics");
    assert.equal(model.describe(lessonNodes[0]!).label, "Intro");
  });

  it("the view description names the user and, for a build that opens any site, the site", async () => {
    const { model } = setup();
    // Tests run with the VeoLMS flavour, which has no fixed site.
    assert.equal(FLAVOUR.fixedSite, null);
    assert.equal(await model.viewDescription(), "Asha on learn.example.com");
  });

  it("course and section rows show lessons done out of all lessons", async () => {
    const { model } = setup({
      lessons: [
        lesson({ done: true }),
        lesson({ locked: true, lockReason: "not_in_access" }),
        lesson(),
      ],
    });
    const [courseNode] = await model.children(undefined);
    assert.equal(model.describe(courseNode!).description, undefined);
    const changed: unknown[] = [];
    model.onDidChange((node) => void changed.push(node));
    const [sectionNode] = await model.children(courseNode!);
    assert.deepEqual(changed, [courseNode]);
    assert.equal(model.describe(courseNode!).description, "1/3");
    assert.equal(model.describe(sectionNode!).description, "1/3");
    assert.equal(model.describe(courseNode!).icon, undefined);
  });

  it("marks lessons with a shape: done, locked or not started, with no emoji", async () => {
    const { model } = setup({
      lessons: [
        lesson({ title: "A", done: true }),
        lesson({ title: "B", locked: true, lockReason: "not_in_access" }),
        lesson({ title: "C" }),
      ],
    });
    const { lessonNodes } = await dig(model);
    const [a, b, c] = commandsOf(lessonNodes, model);
    assert.deepEqual(a!.icon, {
      id: "pass-filled",
      color: "testing.iconPassed",
    });
    assert.deepEqual(b!.icon, { id: "lock", color: "disabledForeground" });
    assert.equal(b!.description, "Locked");
    assert.deepEqual(c!.icon, {
      id: "circle-large-outline",
      color: "descriptionForeground",
    });
    assert.deepEqual([a!.label, b!.label, c!.label], ["A", "B", "C"]);
  });

  it("a locked lesson shows its reason on click and never opens", async () => {
    const { model } = setup({
      lessons: [
        lesson({ locked: true, lockReason: "not_in_access", hasNotes: true }),
      ],
    });
    const { lessonNodes } = await dig(model);
    const view = model.describe(lessonNodes[0]!);
    assert.equal(view.command?.command, "veolms.lockedInfo");
    assert.deepEqual(view.command?.arguments, [lockMessage("not_in_access")]);
    assert.equal(
      lockMessage("not_in_access"),
      "This lesson is locked. Open the course on the website to get access.",
    );

    const kids = await model.children(lessonNodes[0]!);
    assert.equal(kids.length, 1);
    const kid = model.describe(kids[0]!);
    assert.equal(kid.command?.command, "veolms.lockedInfo");
    assert.notEqual(kid.command?.command, "veolms.open");
  });

  it("an unknown lock reason gets a generic message", () => {
    assert.match(lockMessage("something_new"), /locked/i);
    assert.match(lockMessage(null), /locked/i);
  });

  it("Notes and Quiz children appear only when the lesson has them", async () => {
    const quiz = id();
    const { model } = setup({
      lessons: [
        lesson(),
        lesson({ hasNotes: true }),
        lesson({ quizAssignmentId: quiz }),
        lesson({ hasNotes: true, quizAssignmentId: quiz }),
      ],
    });
    const { lessonNodes } = await dig(model);
    const labels = await Promise.all(
      lessonNodes.map(async (n) =>
        (await model.children(n)).map((k) => model.describe(k).label),
      ),
    );
    assert.deepEqual(labels, [[], ["Notes"], ["Quiz"], ["Notes", "Quiz"]]);
    const [notes, qz] = (await model.children(lessonNodes[3]!)).map((k) =>
      model.describe(k),
    );
    assert.equal(notes!.icon, undefined);
    assert.equal(qz!.icon, undefined);
    assert.equal(model.describe(lessonNodes[0]!).collapsible, "none");
    assert.equal(model.describe(lessonNodes[3]!).collapsible, "collapsed");
  });

  it("unlocked Notes and Quiz carry veolms.open with what Task 7 needs", async () => {
    const quiz = id();
    const les = lesson({ hasNotes: true, quizAssignmentId: quiz });
    const { model } = setup({ lessons: [les] });
    const { courseNode, lessonNodes } = await dig(model);
    const [notes, qz] = (await model.children(lessonNodes[0]!)).map((n) =>
      model.describe(n),
    );
    assert.equal(notes!.command?.command, "veolms.open");
    assert.deepEqual(notes!.command?.arguments, [
      { site: SITE, courseId: course.id, lessonId: les.id, kind: "notes" },
    ]);
    assert.deepEqual(qz!.command?.arguments, [
      {
        site: SITE,
        courseId: course.id,
        lessonId: les.id,
        kind: "quiz",
        quizAssignmentId: quiz,
      },
    ]);
    assert.ok(courseNode);
  });

  it("says so plainly when there are no courses", async () => {
    const { model } = setup({ courses: { courses: [] } });
    const kids = await model.children(undefined);
    assert.equal(kids.length, 1);
    assert.equal(model.describe(kids[0]!).label, "No courses yet");
  });

  it("offers sign-in when the site has no token, and adding a site when there is none", async () => {
    const signedOut = setup({ signedIn: false });
    const kids = await signedOut.model.children(undefined);
    assert.equal(kids.length, 1);
    assert.equal(signedOut.model.describe(kids[0]!).label, "Sign in");
    assert.equal(
      signedOut.model.describe(kids[0]!).command?.command,
      "veolms.signIn",
    );
    assert.equal(await signedOut.model.viewDescription(), undefined);
    assert.equal(signedOut.calls.length, 0);

    const none = createTreeModel({
      sites: { active: () => undefined },
      tokens: { get: async () => undefined },
      api: { get: async () => ({}) },
    } as never);
    const [add] = await none.children(undefined);
    assert.equal(none.describe(add!).label, "Add a site");
    assert.equal(none.describe(add!).command?.command, "veolms.addSite");
  });

  it("with a fixed site, a signed-out view stays empty for the welcome", async () => {
    const { model, calls } = setup({ signedIn: false, fixedSite: true });
    assert.deepEqual(await model.children(undefined), []);
    assert.equal(calls.length, 0);
  });

  it("keeps the failure messages at the root", async () => {
    for (const [status, text] of [
      [401, /Signed out\. Press Sign in\./],
      [403, /do not have access/],
      [500, /Could not load/],
    ] as const) {
      const model = createTreeModel({
        sites: { active: () => SITE },
        tokens: {
          get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
        },
        api: {
          get: async () => {
            throw new ApiError(status, "x");
          },
        },
      } as never);
      const kids = await model.children(undefined);
      assert.match(model.describe(kids[0]!).label, text);
    }
  });

  it("shows a plain line when the learner is not in the course", async () => {
    const { model } = setup({ outlineError: new ApiError(403, "no") });
    const [courseNode] = await model.children(undefined);
    const kids = await model.children(courseNode!);
    assert.match(model.describe(kids[0]!).label, /not (in|enrolled)/i);
  });

  it("refresh(courseId) reads that outline again and tells the view; others stay cached", async () => {
    const { model, calls } = setup();
    let changes = 0;
    model.onDidChange(() => changes++);
    await dig(model);
    await dig(model);
    assert.equal(calls.filter((c) => c.endsWith("/outline")).length, 1);
    changes = 0;
    model.refresh(course.id);
    assert.equal(changes, 1);
    await dig(model);
    assert.equal(calls.filter((c) => c.endsWith("/outline")).length, 2);
    assert.equal(calls.filter((c) => c === "/editor/courses").length, 1);
  });
});

describe("the Continue row", () => {
  it("is the first row when there is something to continue", async () => {
    const { model } = setup({ continueRow: async () => ({ title: "Loops" }) });
    const [first, second] = await model.children(undefined);
    const view = model.describe(first!);
    assert.equal(view.label, "▶ Continue: Loops");
    assert.equal(view.command?.command, "veolms.continue");
    assert.equal(second!.kind, "course");
  });
  it("is not there when nothing is left", async () => {
    const { model } = setup({ continueRow: async () => undefined });
    const rows = await model.children(undefined);
    assert.deepEqual(
      rows.map((r) => r.kind),
      ["course"],
    );
  });
  it("is not there when reading it fails", async () => {
    const { model } = setup({
      continueRow: async () => {
        throw new Error("x");
      },
    });
    assert.equal((await model.children(undefined))[0]!.kind, "course");
  });
});

describe("cachedOutline", () => {
  it("asks no one before the outline is known, and returns it after", async () => {
    const { model, calls } = setup();
    const [courseNode] = await model.children(undefined);
    const c = courseNode as Extract<TreeNode, { kind: "course" }>;
    const before = calls.length;
    assert.equal(await model.cachedOutline(SITE, c.course.id), undefined);
    assert.equal(calls.length, before);
    await model.children(courseNode!);
    assert.ok(await model.cachedOutline(SITE, c.course.id));
  });
});

describe("a section row and Download for offline", () => {
  it("is a section row, and shows the last download's result", async () => {
    let note: string | undefined;
    const { model } = setup({ sectionNote: () => note });
    const { sectionNode } = await dig(model);
    assert.equal(model.describe(sectionNode).contextValue, "section");
    assert.equal(model.describe(sectionNode).description, "0/1");
    note = "Saved for offline · 4 labs, 3 notes";
    assert.equal(
      model.describe(sectionNode).description,
      "0/1 · Saved for offline · 4 labs, 3 notes",
    );
  });
});

describe("a section row's failed downloads", () => {
  it("lists them in the tooltip, and has no tooltip without any", async () => {
    let failed: string[] = ["Sum", "Pipe"];
    const { model } = setup({ sectionFailed: () => failed });
    const { sectionNode } = await dig(model);
    assert.equal(
      model.describe(sectionNode).tooltip,
      "Could not download: Sum, Pipe",
    );
    failed = [];
    assert.equal(model.describe(sectionNode).tooltip, undefined);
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
        readOutline: async () => outline,
        writeOutline: async () => {},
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
