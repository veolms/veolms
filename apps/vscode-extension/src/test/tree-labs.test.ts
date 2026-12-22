import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { decorationFor } from "../lab-results.ts";
import { createTreeModel, hasLabs } from "../tree-model.ts";

const SITE = "https://learn.example.com";
const id = () => crypto.randomUUID();
const course = { id: id(), title: "Node", slug: "node" };

const lab = (title: string, kind: string, done = false) => ({
  assignmentId: id(),
  title,
  kind,
  done,
});

const lesson = (over: Record<string, unknown> = {}) => ({
  id: id(),
  title: "Intro",
  slug: "1",
  locked: false,
  lockReason: null,
  done: false,
  hasNotes: true,
  quizAssignmentId: null,
  ...over,
});

function setup(
  lessons: unknown[],
  started?: (site: string, id: string) => boolean | Promise<boolean>,
) {
  const outline = {
    course,
    sections: [{ id: id(), title: "Basics", lessons }],
  };
  const model = createTreeModel({
    sites: { active: () => SITE },
    started,
    tokens: { get: async () => ({ token: "t", tokenId: "i", userName: "A" }) },
    api: {
      get: async (_site: string, path: string, schema: z.ZodType) =>
        schema.parse(
          path.endsWith("/outline") ? outline : { courses: [course] },
        ),
    },
  } as never);
  return { model, outline: outline as never };
}

async function dig(model: ReturnType<typeof setup>["model"]) {
  const [courseNode] = await model.children(undefined);
  const [sectionNode] = await model.children(courseNode!);
  const [lessonNode] = await model.children(sectionNode!);
  return { courseNode: courseNode!, lessonNode: lessonNode! };
}

describe("lab rows", () => {
  const double = lab("Double it", "function");
  const streams = lab("Streams", "node", true);
  const page = lab("Page", "web");
  const withLabs = lesson({ labs: [double, streams, page] });

  it("follow notes and quiz, with a mark for each kind", async () => {
    const { model } = setup([withLabs]);
    const { lessonNode } = await dig(model);
    const kids = await model.children(lessonNode);
    assert.deepEqual(
      kids.map((k) => k.kind),
      ["child", "lab", "lab", "lab"],
    );
    const views = kids.slice(1).map((k) => model.describe(k));
    assert.deepEqual(
      views.map((v) => v.label),
      ["Double it", "Streams", "Page"],
    );
    // One status mark per row, no per-kind icon: Streams is done, the others are not started.
    assert.deepEqual(views[0]!.icon, {
      id: "circle-large-outline",
      color: "descriptionForeground",
    });
    assert.deepEqual(views[1]!.icon, {
      id: "pass-filled",
      color: "testing.iconPassed",
    });
    assert.equal(
      views[0]!.resourceUri,
      `veolms-lab:/${double.assignmentId}?done=0`,
    );
    assert.equal(
      views[1]!.resourceUri,
      `veolms-lab:/${streams.assignmentId}?done=1`,
    );
    assert.deepEqual(views[2]!.icon, {
      id: "circle-large-outline",
      color: "descriptionForeground",
    });
    assert.equal(views[2]!.description, "Online");
    assert.equal(views[2]!.resourceUri, undefined);
    assert.equal(model.describe(lessonNode).collapsible, "collapsed");
  });

  it("a passed lab has one mark: its green icon, and no badge", async () => {
    const { model } = setup([withLabs]);
    const { lessonNode } = await dig(model);
    const [, , passed] = await model.children(lessonNode);
    const view = model.describe(passed!);
    assert.equal(view.icon?.id, "pass-filled");
    assert.equal(
      decorationFor(view.resourceUri!, { get: () => undefined }),
      undefined,
    );
  });

  it("a lab with a check result but no pass shows the filled mark", async () => {
    const started = new Set<string>([double.assignmentId]);
    const { model } = setup([withLabs], (_site, a) => started.has(a));
    const { lessonNode } = await dig(model);
    const views = (await model.children(lessonNode))
      .slice(1)
      .map((k) => model.describe(k));
    assert.deepEqual(views[0]!.icon, {
      id: "circle-large-filled",
      color: "focusBorder",
    });
    // Done wins over started.
    assert.equal(views[1]!.icon?.id, "pass-filled");
  });

  it("a lab with a saved attempt shows the started mark after reload", async () => {
    const saved = new Map([[`${SITE}|${double.assignmentId}`, [{ n: 1 }]]]);
    const asked: string[] = [];
    const { model } = setup([withLabs], async (site, a) => {
      asked.push(a);
      return (saved.get(`${site}|${a}`) ?? []).length > 0;
    });
    const { lessonNode } = await dig(model);
    const views = (await model.children(lessonNode))
      .slice(1)
      .map((k) => model.describe(k));
    assert.equal(views[0]!.icon?.id, "circle-large-filled");
    // Done labs and online labs are not looked up.
    assert.deepEqual(asked, [double.assignmentId]);
  });

  it("open a local lab on the machine", async () => {
    const { model } = setup([withLabs]);
    const { lessonNode } = await dig(model);
    const [, local] = await model.children(lessonNode);
    const view = model.describe(local!);
    assert.equal(view.command?.command, "veolms.openLab");
    assert.deepEqual(view.command?.arguments, [
      {
        site: SITE,
        courseId: course.id,
        lessonId: (withLabs as { id: string }).id,
        assignmentId: double.assignmentId,
      },
    ]);
  });

  it("open an online lab on its page", async () => {
    const { model } = setup([withLabs]);
    const { lessonNode } = await dig(model);
    const kids = await model.children(lessonNode);
    const view = model.describe(kids[3]!);
    assert.equal(view.command?.command, "veolms.open");
    assert.deepEqual(view.command?.arguments, [
      {
        site: SITE,
        courseId: course.id,
        lessonId: (withLabs as { id: string }).id,
        kind: "online-lab",
        assignmentId: page.assignmentId,
      },
    ]);
  });

  it("are absent from an older server's lessons", async () => {
    const { model, outline } = setup([lesson()]);
    const { lessonNode } = await dig(model);
    assert.deepEqual(
      (await model.children(lessonNode)).map((k) => k.kind),
      ["child"],
    );
    assert.equal(hasLabs(outline), false);
  });

  it("count as labs once any lesson has the field, even empty", () => {
    const { outline } = setup([lesson(), lesson({ labs: [] })]);
    assert.equal(hasLabs(outline), true);
  });

  it("are absent from a locked lesson", async () => {
    const { model } = setup([
      lesson({
        locked: true,
        lockReason: "not_in_access",
        hasNotes: false,
        labs: [double],
      }),
    ]);
    const { lessonNode } = await dig(model);
    assert.deepEqual(
      (await model.children(lessonNode)).map((k) => k.kind),
      [],
    );
    assert.equal(model.describe(lessonNode).collapsible, "none");
  });
});

describe("row menus", () => {
  const local = lab("Double it", "function");
  const online = lab("Page", "react");

  it("match a local lab only, and a course known to have labs", async () => {
    const { model } = setup([lesson({ labs: [local, online] })]);
    const { courseNode, lessonNode } = await dig(model);
    const [, a, b] = await model.children(lessonNode);
    assert.equal(model.describe(courseNode).contextValue, "course-labs");
    assert.equal(model.describe(a!).contextValue, "lab");
    assert.equal(model.describe(b!).contextValue, undefined);
  });

  it("show no Set up button on a course before it is opened", async () => {
    const { model } = setup([lesson({ labs: [local] })]);
    const [courseNode] = await model.children(undefined);
    assert.equal(model.describe(courseNode!).contextValue, "course");
  });

  it("add the button to that one course row once its outline has labs", async () => {
    const { model } = setup([lesson({ labs: [] })]);
    const [courseNode] = await model.children(undefined);
    const changed: unknown[] = [];
    model.onDidChange((node) => void changed.push(node));
    await model.children(courseNode!);
    assert.deepEqual(changed, [courseNode]);
    assert.equal(model.describe(courseNode!).contextValue, "course-labs");
  });

  it("never show the button for an older server, even after a refresh", async () => {
    const { model } = setup([lesson()]);
    const { courseNode } = await dig(model);
    assert.equal(model.describe(courseNode).contextValue, "course");
    model.refresh();
    assert.equal(model.describe(courseNode).contextValue, "course");
    await model.children(courseNode);
    assert.equal(model.describe(courseNode).contextValue, "course");
  });

  it("keep the button through one course's refresh, but not through a refresh of everything (the account may have changed)", async () => {
    const { model } = setup([lesson({ labs: [local] })]);
    const { courseNode } = await dig(model);
    model.refresh(course.id);
    assert.equal(model.describe(courseNode).contextValue, "course-labs");
    assert.ok(model.describe(courseNode).description);
    model.refresh();
    assert.notEqual(model.describe(courseNode).contextValue, "course-labs");
    assert.equal(model.describe(courseNode).description, undefined);
  });
});
