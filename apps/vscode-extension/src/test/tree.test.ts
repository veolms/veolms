import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError, WrongAccountError } from "../api.ts";
import { FLAVOUR } from "../flavour.ts";
import { decorationFor } from "../lab-results.ts";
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
    continueRow?: () => Promise<{ title: string; start: boolean } | undefined>;
    sectionNote?: (site: string, sectionId: string) => string | undefined;
    sectionFailed?: (site: string, sectionId: string) => string[];
    last?: () => unknown;
    who?: () => string;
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
    last: opts.last && (async () => opts.last!()),
    who: opts.who && (async () => opts.who!()),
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

  it("a course row shows its percent once the outline is read; a section its count", async () => {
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
    assert.equal(model.describe(courseNode!).description, "33%");
    assert.equal(
      model.describe(courseNode!).tooltip,
      `${course.title}: 1 of 3 lessons done`,
    );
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
    // Notes and quiz are told apart by colour as well as shape.
    assert.deepEqual(notes!.icon, { id: "book", color: "charts.orange" });
    assert.deepEqual(qz!.icon, { id: "lightbulb", color: "charts.yellow" });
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

  it("with no courses, says where to find one and opens the website", async () => {
    const { model } = setup({ courses: { courses: [] } });
    const kids = await model.children(undefined);
    assert.equal(kids.length, 1);
    const view = model.describe(kids[0]!);
    assert.equal(view.label, "No courses yet. Find one on the website.");
    assert.equal(view.command?.command, "vscode.open");
    assert.deepEqual(view.command?.arguments, [SITE]);
  });

  it("opens the only course by itself; two courses stay closed", async () => {
    const one = setup();
    const [only] = await one.model.children(undefined);
    assert.equal(one.model.describe(only!).collapsible, "expanded");
    const two = setup({
      courses: { courses: [course, { id: id(), title: "Git", slug: "git" }] },
    });
    const rows = await two.model.children(undefined);
    assert.deepEqual(
      rows.map((r) => two.model.describe(r).collapsible),
      ["collapsed", "collapsed"],
    );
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
      [0, /Could not load\. Check your connection/],
      [500, /Could not load\. The website had a problem/],
      // An answer made for a newer extension.
      [200, /Could not load\. Update the extension/],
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
    // The list is read again too: it carries each course's percent.
    assert.equal(calls.filter((c) => c === "/editor/courses").length, 2);
  });
});

describe("the Continue row", () => {
  it("is the first row when there is something to continue", async () => {
    const { model } = setup({
      continueRow: async () => ({ title: "Loops", start: false }),
    });
    const [first, second] = await model.children(undefined);
    assert.deepEqual(model.describe(first!), {
      id: `site:${SITE}:continue`,
      label: "Continue: Loops",
      icon: { id: "debug-continue" },
      collapsible: "none",
      command: {
        command: "veolms.continue",
        title: "Continue: Loops",
        arguments: undefined,
      },
    });
    assert.equal(second!.kind, "course");
  });
  it("says Start before anything was opened", async () => {
    const { model } = setup({
      continueRow: async () => ({ title: "Loops", start: true }),
    });
    const [first] = await model.children(undefined);
    assert.equal(model.describe(first!).label, "Start: Loops");
    assert.equal(model.describe(first!).command?.command, "veolms.continue");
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

describe("onlyCourse", () => {
  const two = [course, { id: id(), title: "Git", slug: "git" }];

  it("reads the list before the view was ever opened, and only once", async () => {
    const { model, calls } = setup();
    assert.equal(await model.onlyCourse(SITE), course.id);
    await model.children(undefined);
    assert.equal(await model.onlyCourse(SITE), course.id);
    assert.deepEqual(calls, ["/editor/courses"]);
  });

  it("is undefined with no course or more than one", async () => {
    for (const courses of [[], two]) {
      const { model } = setup({ courses: { courses } });
      assert.equal(await model.onlyCourse(SITE), undefined);
    }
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
    assert.equal(await alice.model.onlyCourse(SITE), course.id);
    const bob = offline(() => "bob", unreachable);
    await assert.rejects(bob.model.onlyCourse(SITE), ApiError);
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
    await assert.rejects(model.onlyCourse(SITE), WrongAccountError);
    assert.deepEqual(asked, []);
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
      "Basics. Could not download: Sum, Pipe",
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

describe("the root rows around the current course", () => {
  const git = { id: id(), title: "Git", slug: "git" };
  const react = { id: id(), title: "React", slug: "react" };
  const three = { courses: [git, course, react] };
  const at = (courseId: string) => () => ({
    courseId,
    lessonId: id(),
    kind: "notes",
  });
  const root = `site:${SITE}`;

  it("Continue, then the last opened course expanded, then the others folded away", async () => {
    const { model } = setup({
      courses: three,
      last: at(course.id),
      continueRow: async () => ({ title: "Loops", start: false }),
    });
    const rows = await model.children(undefined);
    const views = rows.map((r) => model.describe(r));
    assert.deepEqual(
      views.map((v) => [v.label, v.collapsible]),
      [
        ["Continue: Loops", "none"],
        ["Node", "expanded"],
        ["My other courses", "collapsed"],
      ],
    );
    assert.equal(views[2]!.description, "2");
    const others = await model.children(rows[2]!);
    const inside = others.map((r) => model.describe(r));
    assert.deepEqual(
      inside.map((v) => [v.label, v.collapsible]),
      [
        ["Git", "collapsed"],
        ["React", "collapsed"],
      ],
    );
    assert.equal(views[1]!.id, `${root}/current/c:${course.id}`);
    assert.equal(inside[0]!.id, `${root}/others/c:${git.id}`);
    assert.equal(others[0]!.parent, rows[2]);
    const [section] = await model.children(rows[1]!);
    assert.ok(model.describe(section!).id.startsWith(`${views[1]!.id}/s:`));
    assert.equal(section!.parent, rows[1]);
  });

  it("a last-opened course that left the list counts as none: every course, folded", async () => {
    const { model } = setup({ courses: three, last: at(id()) });
    const rows = await model.children(undefined);
    assert.deepEqual(
      rows.map((r) => {
        const v = model.describe(r);
        return [v.label, v.collapsible, v.id];
      }),
      [git, course, react].map((c) => [
        c.title,
        "collapsed",
        `${root}/c:${c.id}`,
      ]),
    );
  });

  it("the only course is the current one, with no row for others", async () => {
    const { model } = setup();
    const rows = await model.children(undefined);
    assert.equal(rows.length, 1);
    const view = model.describe(rows[0]!);
    assert.equal(view.collapsible, "expanded");
    assert.equal(view.id, `${root}/current/c:${course.id}`);
  });
});

describe("a course's percent", () => {
  const percent = async (progress?: { done: number; total: number }) => {
    const { model } = setup({
      courses: { courses: [{ ...course, progress }] },
    });
    const [row] = await model.children(undefined);
    const view = model.describe(row!);
    return [view.description, view.tooltip];
  };

  it("comes from the list before the outline is read", async () => {
    assert.deepEqual(await percent({ done: 12, total: 25 }), [
      "48%",
      `${course.title}: 12 of 25 lessons done`,
    ]);
  });

  it("is never 100% with a lesson left, and never 0% with one done", async () => {
    assert.equal((await percent({ done: 399, total: 400 }))[0], "99%");
    assert.equal((await percent({ done: 400, total: 400 }))[0], "100%");
    assert.equal((await percent({ done: 1, total: 400 }))[0], "1%");
    assert.equal((await percent({ done: 0, total: 400 }))[0], "0%");
  });

  it("is not shown with no lessons, or when the server sends none", async () => {
    assert.deepEqual(await percent({ done: 0, total: 0 }), [
      undefined,
      undefined,
    ]);
    assert.deepEqual(await percent(), [undefined, undefined]);
  });

  const listed = (progress: () => { done: number; total: number }) => {
    let lists = 0;
    const other = { id: id(), title: "Git", slug: "git" };
    const model = createTreeModel({
      sites: { active: () => SITE },
      tokens: {
        get: async () => ({ token: "t", tokenId: "i", userName: "A" }),
      },
      api: {
        get: async (_s: string, path: string, schema: z.ZodType) => {
          if (path.endsWith("/outline"))
            return schema.parse({ course: other, sections: [] });
          lists++;
          return schema.parse({
            courses: [course, { ...other, progress: progress() }],
          });
        },
      },
      last: async () => ({ courseId: course.id, lessonId: id() }),
    } as never);
    const others = async () => {
      const rows = await model.children(undefined);
      const [git] = await model.children(rows.at(-1)!);
      return model.describe(git!).description;
    };
    return { model, others, other, lists: () => lists };
  };

  it("takes the server's newer numbers after a refresh", async () => {
    let done = 1;
    const t = listed(() => ({ done, total: 10 }));
    assert.equal(await t.others(), "10%");
    done = 2;
    t.model.refresh();
    assert.equal(await t.others(), "20%");
  });

  it("a change in a course that is not the current one reads the list again", async () => {
    let done = 1;
    const t = listed(() => ({ done, total: 10 }));
    assert.equal(await t.others(), "10%");
    done = 2;
    t.model.refresh(t.other.id);
    assert.equal(await t.others(), "20%");
    assert.equal(t.lists(), 2);
  });
});

describe("a change in the current course", () => {
  it("reaches its row even when its lessons are not asked for", async () => {
    // Collapsed, or the view hidden: VS Code asks for the top level only.
    const server = {
      courses: [{ ...course, progress: { done: 0, total: 1 } }],
    };
    const { model } = setup({ courses: server });
    await dig(model);
    server.courses[0]!.progress = { done: 1, total: 1 };
    model.refresh(course.id);
    const [row] = await model.children(undefined);
    assert.equal(model.describe(row!).description, "100%");
  });
});

describe("a finished section", () => {
  it("is ticked; an empty one is not", async () => {
    const done = setup({
      lessons: [lesson({ done: true }), lesson({ done: true })],
    });
    const { sectionNode } = await dig(done.model);
    assert.equal(done.model.describe(sectionNode).description, "2/2 \u2713");
    const empty = setup({ lessons: [] });
    const [c] = await empty.model.children(undefined);
    const [s] = await empty.model.children(c!);
    assert.equal(empty.model.describe(s!).description, "0/0");
  });
});

describe("You are here", () => {
  const here = lesson({
    title: "Here",
    hasNotes: true,
    quizAssignmentId: id(),
  });
  const other = lesson({ title: "Other" });
  const last =
    (kind: string, over: Record<string, unknown> = {}) =>
    () => ({
      courseId: course.id,
      lessonId: here.id,
      kind,
      ...over,
    });

  it("is on the lesson that holds the last opened item", async () => {
    const { model } = setup({ lessons: [here, other], last: last("notes") });
    const { lessonNodes } = await dig(model);
    assert.deepEqual(
      lessonNodes.map((n) => model.describe(n).description),
      ["You are here", undefined],
    );
    const [mark, plain] = lessonNodes.map((n) => model.describe(n).resourceUri);
    assert.deepEqual(decorationFor(mark!, { get: () => undefined }), {
      color: "textLink.foreground",
    });
    assert.equal(plain, undefined);
    // A screen reader reads the tooltip in place of the row.
    assert.equal(model.describe(lessonNodes[0]!).tooltip, "You are here: Here");
  });

  it("a locked lesson keeps Locked", async () => {
    const locked = lesson({
      id: here.id,
      locked: true,
      lockReason: "not_in_access",
    });
    const { model } = setup({ lessons: [locked], last: last("notes") });
    const { lessonNodes } = await dig(model);
    assert.equal(model.describe(lessonNodes[0]!).description, "Locked");
    // The title stays: a screen reader reads the tooltip in place of the row.
    assert.match(
      model.describe(lessonNodes[0]!).tooltip!,
      new RegExp(`^${model.describe(lessonNodes[0]!).label}\\. `),
    );
  });

  /** The ids from the row up to the top, as reveal walks them with getParent. */
  const chain = (model: ReturnType<typeof setup>["model"], node: TreeNode) => {
    const ids: string[] = [];
    for (let n: TreeNode | undefined = node; n; n = n.parent)
      ids.unshift(model.describe(n).id);
    return ids;
  };

  it("finds the opened row, with the ids and parents the tree gives", async () => {
    for (const kind of ["notes", "quiz"]) {
      const { model, calls } = setup({
        lessons: [other, here],
        last: last(kind),
      });
      const row = await model.lastRow();
      assert.equal(model.describe(row!).label.toLowerCase(), kind);
      const { courseNode, sectionNode, lessonNodes } = await dig(model);
      const [kid] = (await model.children(lessonNodes[1]!)).filter(
        (k) => model.describe(k).label.toLowerCase() === kind,
      );
      assert.deepEqual(chain(model, row!), [
        model.describe(courseNode).id,
        model.describe(sectionNode).id,
        model.describe(lessonNodes[1]!).id,
        model.describe(kid!).id,
      ]);
      assert.equal(calls.length, 2);
    }
  });

  it("finds a lab's row", async () => {
    const assignmentId = id();
    const withLab = {
      ...here,
      labs: [{ assignmentId, title: "Sum", kind: "node", done: false }],
    };
    const { model } = setup({
      lessons: [withLab],
      last: last("lab", { assignmentId }),
    });
    const row = await model.lastRow();
    assert.equal(model.describe(row!).label, "Sum");
  });

  it("falls back to the lesson when the item left it", async () => {
    const { model } = setup({
      lessons: [other],
      last: () => ({ courseId: course.id, lessonId: other.id, kind: "quiz" }),
    });
    const row = await model.lastRow();
    assert.equal(model.describe(row!).label, "Other");
  });

  it("reads nothing more when the view draws at the same time", async () => {
    const { model, calls } = setup({ lessons: [here], last: last("notes") });
    const drawn = (async () => {
      const [c] = await model.children(undefined);
      await model.children(c!);
    })();
    const [row] = await Promise.all([model.lastRow(), drawn]);
    assert.ok(row);
    assert.deepEqual(calls, [
      "/editor/courses",
      `/editor/courses/${course.id}/outline`,
    ]);
  });

  it("is nowhere with nothing opened, a course that left, or nobody signed in", async () => {
    for (const opts of [
      { last: () => undefined },
      { last: () => ({ courseId: id(), lessonId: here.id, kind: "notes" }) },
      { last: last("notes"), signedIn: false },
    ]) {
      const { model } = setup({ lessons: [here], ...opts });
      assert.equal(await model.lastRow(), undefined);
    }
  });

  it("is nowhere when the account changes while it is looked for", async () => {
    let account = "a";
    const { model } = setup({
      lessons: [here],
      who: () => account,
      last: () => {
        const item = last("notes")();
        queueMicrotask(() => (account = "b"));
        return item;
      },
    });
    assert.equal(await model.lastRow(), undefined);
  });
});
