import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError } from "../api.ts";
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
    outlineError?: ApiError;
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
  } as never);
  return { model, calls };
}

async function dig(model: ReturnType<typeof setup>["model"]) {
  const [siteNode] = await model.children(undefined);
  const [courseNode] = await model.children(siteNode!);
  const [sectionNode] = await model.children(courseNode!);
  const lessonNodes = await model.children(sectionNode!);
  return {
    siteNode: siteNode!,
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
  it("shows the active site with the signed-in name, then courses, sections, lessons", async () => {
    const { model } = setup();
    const { siteNode, courseNode, sectionNode, lessonNodes } = await dig(model);
    assert.equal(model.describe(siteNode).label, SITE);
    assert.match(model.describe(siteNode).description ?? "", /Asha/);
    assert.equal(model.describe(courseNode).label, "Node");
    assert.equal(model.describe(sectionNode).label, "Basics");
    assert.equal(model.describe(lessonNodes[0]!).label, "Intro");
  });

  it("marks done lessons with a tick and locked ones with a lock", async () => {
    const { model } = setup({
      lessons: [
        lesson({ title: "A", done: true }),
        lesson({ title: "B", locked: true, lockReason: "not_in_access" }),
      ],
    });
    const { lessonNodes } = await dig(model);
    const [a, b] = commandsOf(lessonNodes, model);
    assert.match(a!.label, /✓/);
    assert.match(b!.label, /🔒/);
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
    assert.deepEqual(labels, [
      [],
      ["📄 Notes"],
      ["❓ Quiz"],
      ["📄 Notes", "❓ Quiz"],
    ]);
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
    const [siteNode] = await model.children(undefined);
    const kids = await model.children(siteNode!);
    assert.equal(kids.length, 1);
    assert.equal(model.describe(kids[0]!).label, "No courses yet");
  });

  it("offers sign-in when the site has no token, and adding a site when there is none", async () => {
    const signedOut = setup({ signedIn: false });
    const [node] = await signedOut.model.children(undefined);
    const kids = await signedOut.model.children(node!);
    assert.equal(
      signedOut.model.describe(kids[0]!).command?.command,
      "veolms.signIn",
    );
    assert.equal(signedOut.calls.length, 0);

    const none = createTreeModel({
      sites: { active: () => undefined },
      tokens: { get: async () => undefined },
      api: { get: async () => ({}) },
    } as never);
    const [add] = await none.children(undefined);
    assert.equal(none.describe(add!).command?.command, "veolms.addSite");
  });

  it("shows a plain line when the learner is not in the course", async () => {
    const { model } = setup({ outlineError: new ApiError(403, "no") });
    const [siteNode] = await model.children(undefined);
    const [courseNode] = await model.children(siteNode!);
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
    model.refresh(course.id);
    assert.equal(changes, 1);
    await dig(model);
    assert.equal(calls.filter((c) => c.endsWith("/outline")).length, 2);
    assert.equal(calls.filter((c) => c === "/editor/courses").length, 1);
  });
});
