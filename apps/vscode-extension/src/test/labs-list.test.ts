import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EditorOutline } from "@veolms/contracts";

import { ApiError } from "../api.ts";
import {
  createLabsList,
  labPlace,
  nextInBar,
  type BarModel,
} from "../labs-list.ts";

const SITE = "https://learn.example.com";

const lab = (title: string, kind = "function", done = false) => ({
  assignmentId: title,
  title,
  kind,
  done,
});

const lesson = (title: string, labs: unknown[], locked = false) => ({
  id: `l-${title}`,
  title,
  locked,
  labs,
});

const outline = (id: string, ...lessons: unknown[]) =>
  ({
    course: { id, title: `Course ${id}`, slug: id },
    sections: [{ id: "s", title: "Basics", lessons }],
  }) as unknown as EditorOutline;

function setup(
  outlines: (EditorOutline | { id: string; error: Error })[],
  over: {
    last?: { courseId: string; assignmentId?: string };
    who?: () => Promise<string | undefined>;
    choices?: [string, boolean][];
    /** The saved copy: these courses have an outline in it. */
    copy?: string[];
    /** Courses the site says have no labs. */
    bare?: string[];
  } = {},
) {
  const asked: string[] = [];
  const info = (id: string) => ({
    id,
    title: `Course ${id}`,
    slug: id,
    ...(over.bare?.includes(id) ? { hasLabs: false } : {}),
  });
  const choices = new Map(over.choices);
  const idOf = (o: (typeof outlines)[number]) =>
    "error" in o ? o.id : o.course.id;
  const list = createLabsList({
    model: {
      courses: async () => outlines.map((o) => info(idOf(o))),
      cachedCourses: async () =>
        over.copy && outlines.map((o) => info(idOf(o))),
      cachedOutline: async (_site, courseId) =>
        over.copy?.includes(courseId)
          ? (outlines.find((o) => idOf(o) === courseId) as EditorOutline)
          : undefined,
      outline: async (_site, courseId) => {
        asked.push(courseId);
        const found = outlines.find((o) => idOf(o) === courseId)!;
        if ("error" in found) throw found.error;
        return found;
      },
    },
    site: () => SITE,
    who: over.who ?? (async () => "a"),
    last: async () => over.last,
    opened: {
      get: (id) => choices.get(id),
      set: async (id, open) => void choices.set(id, open),
    },
  });
  return { list, choices, asked };
}

async function coursesOf(list: { read(): Promise<BarModel | undefined> }) {
  const model = await list.read();
  assert.equal(model?.kind, "courses");
  return model as Extract<BarModel, { kind: "courses" }>;
}

const node = outline(
  "node",
  lesson("Servers", [
    lab("Hello", "node", true),
    lab("Page", "web"),
    lab("Echo", "node"),
  ]),
  lesson("Talk", []),
  lesson("Locked", [lab("Secret")], true),
  lesson("Numbers", [
    lab("Prime", "function", true),
    lab("Even"),
    lab("Widget", "react"),
  ]),
);
const js = outline("js", lesson("Strings", [lab("Reverse")]));
const empty = outline("empty", lesson("Talk", []));

describe("the labs in the left bar", () => {
  it("groups labs by lecture in outline order, leaving out lectures and courses without labs", async () => {
    const { courses, failed } = await coursesOf(setup([empty, node]).list);
    assert.deepEqual(failed, []);
    assert.deepEqual(
      courses.map((c) => c.title),
      ["Course node"],
    );
    assert.deepEqual(
      courses[0]!.lectures.map((l) => [l.title, l.labs.map((x) => x.title)]),
      [
        ["Servers", ["Hello", "Page", "Echo"]],
        ["Numbers", ["Prime", "Even", "Widget"]],
      ],
    );
  });

  it("counts done and total over the labs, a locked lesson adding nothing", async () => {
    const [course] = (await coursesOf(setup([node]).list)).courses;
    assert.deepEqual([course!.done, course!.total], [2, 6]);
  });

  it("marks web and react labs as online", async () => {
    const [course] = (await coursesOf(setup([node]).list)).courses;
    assert.deepEqual(
      course!.lectures
        .flatMap((l) => l.labs)
        .filter((l) => l.online)
        .map((l) => l.title),
      ["Page", "Widget"],
    );
  });

  it("says which lab was opened last", async () => {
    const { list } = setup([node], {
      last: { courseId: "node", assignmentId: "Echo" },
    });
    const [course] = (await coursesOf(list)).courses;
    assert.deepEqual(
      course!.lectures.flatMap((l) => l.labs).filter((l) => l.here),
      [
        {
          lessonId: "l-Servers",
          assignmentId: "Echo",
          title: "Echo",
          done: false,
          here: true,
          online: false,
        },
      ],
    );
  });

  it("opens the last lab's course, else the first, and a saved choice wins", async () => {
    const open = async (over: Parameters<typeof setup>[1]) =>
      (await coursesOf(setup([node, js], over).list)).courses.map(
        (c) => c.open,
      );
    assert.deepEqual(await open({}), [true, false]);
    assert.deepEqual(await open({ last: { courseId: "js" } }), [false, true]);
    assert.deepEqual(await open({ last: { courseId: "gone" } }), [true, false]);
    assert.deepEqual(
      await open({
        choices: [
          ["node", false],
          ["js", true],
        ],
      }),
      [false, true],
    );
  });

  it("remembers a course the learner folds or opens", async () => {
    const { list, choices } = setup([node, js]);
    await list.read();
    await list.toggle("node");
    await list.toggle("js");
    assert.deepEqual(
      [...choices],
      [
        ["node", false],
        ["js", true],
      ],
    );
    await list.toggle("node");
    assert.equal(choices.get("node"), true);
  });

  it("does not fold by itself a course that was open by default", async () => {
    const over: { last?: { courseId: string } } = {};
    const { list } = setup([node, js], over);
    await list.read();
    await list.toggle("js");
    over.last = { courseId: "js" };
    assert.deepEqual(
      (await coursesOf(list)).courses.map((c) => c.open),
      [true, true],
    );
  });

  it("keeps the other courses when one outline cannot be read", async () => {
    const { list } = setup([{ id: "bad", error: new ApiError(500, "no") }, js]);
    const { courses, failed } = await coursesOf(list);
    assert.deepEqual(
      courses.map((c) => c.id),
      ["js"],
    );
    assert.equal(failed.length, 1);
    assert.deepEqual([failed[0]!.id, failed[0]!.title], ["bad", "Course bad"]);
    assert.match(failed[0]!.text, /^Could not load\./);
  });

  it("draws nothing when the account changes during a read", async () => {
    let asked = 0;
    const { list } = setup([node], {
      who: async () => (asked++ === 0 ? "a" : "b"),
    });
    assert.equal(await list.read(), undefined);
  });

  it("asks for a sign-in when nobody is signed in", async () => {
    const { list } = setup([node], { who: async () => undefined });
    assert.deepEqual(await list.read(), { kind: "signedOut" });
  });

  it("is an empty list when no course has labs", async () => {
    assert.deepEqual(await setup([empty]).list.read(), {
      kind: "courses",
      courses: [],
      failed: [],
    });
  });
});

describe("where a lab sits in its course", () => {
  it("counts every lab, with its neighbours", () => {
    const place = labPlace(node, "Echo")!;
    assert.deepEqual([place.n, place.total], [3, 6]);
    assert.equal(place.prev?.title, "Hello");
    assert.equal(place.next?.title, "Prime");
  });

  it("has no previous on the first and no next on the last lab to run here", () => {
    assert.equal(labPlace(node, "Hello")!.prev, undefined);
    assert.equal(labPlace(node, "Even")!.next, undefined);
    assert.equal(labPlace(node, "Secret"), undefined);
  });

  it("counts a website lab between two but skips it", () => {
    const place = labPlace(
      outline("c", lesson("L", [lab("One"), lab("Site", "web"), lab("Three")])),
      "One",
    )!;
    assert.deepEqual([place.total, place.next?.title], [3, "Three"]);
  });
});

describe("the next lab to offer", () => {
  const bar = async (...outlines: EditorOutline[]) =>
    (await coursesOf(setup(outlines).list)).courses;
  const titleOf = (found: ReturnType<typeof nextInBar>) =>
    found && [found.courseId, found.lab.title];

  it("goes on later in the course, then earlier in it", async () => {
    const courses = await bar(node, js);
    const from = (assignmentId: string) =>
      titleOf(nextInBar(courses, { courseId: "node", assignmentId }));
    assert.deepEqual(from("Hello"), ["node", "Echo"]);
    assert.deepEqual(from("Even"), ["node", "Echo"]);
  });

  it("takes the later lab over an earlier unfinished one", async () => {
    const three = outline("t", lesson("L", [lab("A"), lab("B"), lab("C")]));
    assert.deepEqual(
      titleOf(
        nextInBar(await bar(three), { courseId: "t", assignmentId: "B" }),
      ),
      ["t", "C"],
    );
  });

  it("stays in its own course before the courses listed above it", async () => {
    assert.deepEqual(
      titleOf(
        nextInBar(await bar(js, node), {
          courseId: "node",
          assignmentId: "Hello",
        }),
      ),
      ["node", "Echo"],
    );
  });

  it("goes on to the second course when the first is finished", async () => {
    const done = outline("done", lesson("L", [lab("Old", "node", true)]));
    assert.deepEqual(
      titleOf(
        nextInBar(await bar(done, js), {
          courseId: "done",
          assignmentId: "Old",
        }),
      ),
      ["js", "Reverse"],
    );
  });

  it("starts at the first listed course with nothing opened", async () => {
    assert.deepEqual(titleOf(nextInBar(await bar(empty, js))), [
      "js",
      "Reverse",
    ]);
  });

  it("is nothing when only website labs are left", async () => {
    const site = outline("s", lesson("L", [lab("Site", "web")]));
    assert.equal(nextInBar(await bar(site)), undefined);
  });
});

describe("a course the site says has no labs", () => {
  it("is not asked for its outline", async () => {
    const { list, asked } = setup([empty, node, js], { bare: ["empty"] });
    const { courses, failed } = await coursesOf(list);
    assert.deepEqual(asked, ["node", "js"]);
    assert.deepEqual(failed, []);
    assert.deepEqual(
      courses.map((c) => c.id),
      ["node", "js"],
    );
  });
});

describe("the saved copy of the list", () => {
  it("is the list as last read, with no request to the site", async () => {
    const { list, asked } = setup([node, empty], {
      copy: ["node"],
      bare: ["empty"],
    });
    const copy = await list.saved();
    assert.equal(copy?.kind, "courses");
    assert.deepEqual(asked, []);
    assert.deepEqual(copy, await list.read());
  });

  it("is left out when part of it is missing, or when it would only say there are no labs", async () => {
    assert.equal(await setup([node]).list.saved(), undefined);
    assert.equal(
      await setup([node, js], { copy: ["node"] }).list.saved(),
      undefined,
    );
    assert.equal(
      await setup([empty], { copy: ["empty"] }).list.saved(),
      undefined,
    );
  });

  it("is never given to an account that signed in while it was read", async () => {
    let calls = 0;
    const { list } = setup([node], {
      copy: ["node"],
      who: async () => (calls++ === 0 ? "a" : "b"),
    });
    assert.equal(await list.saved(), undefined);
  });
});
