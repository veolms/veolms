import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { createDeepLink } from "../deeplink.ts";
import { createPanel, embedAddress } from "../panel.ts";
import { SiteList } from "../sites.ts";
import { lockMessage, type OpenArgs } from "../tree-model.ts";
import { tryLinkUri, type TryLink } from "../try-link.ts";

const KNOWN = "https://learn.example.com";
const NEW = "https://other.example.org";
const id = () => crypto.randomUUID();
const COURSE = id();
const LESSON = id();

function setup(
  opts: {
    confirm?: boolean;
    signedIn?: string[];
    known?: string[];
    time?: () => number;
    fixedSite?: string;
  } = {},
) {
  const data = new Map<string, unknown>([
    ["veolms.sites", opts.known ?? [KNOWN]],
  ]);
  const sites = new SiteList(
    {
      get: <T>(k: string, d: T) => (data.has(k) ? (data.get(k) as T) : d),
      update: async (k, v) => void data.set(k, v),
    },
    opts.fixedSite ?? null,
  );
  const signedIn = new Set(opts.signedIn ?? [KNOWN]);
  const log = {
    confirms: [] as string[],
    errors: [] as string[],
    signIns: [] as string[],
    opened: [] as OpenArgs[],
    tried: [] as TryLink[],
  };
  let time = 1_000_000;
  const link = createDeepLink({
    sites,
    fixedSite: opts.fixedSite ?? null,
    tokens: {
      get: async (site) =>
        signedIn.has(site)
          ? { token: "t", tokenId: "i", userName: "Asha" }
          : undefined,
    },
    startSignIn: async (origin) => void log.signIns.push(origin),
    confirm: async (m) => (log.confirms.push(m), opts.confirm ?? true),
    showError: (m) => void log.errors.push(m),
    open: async (args) => void log.opened.push(args),
    tryIt: async (link) => void log.tried.push(link),
    now: () => time,
  });
  const open = (params: Record<string, string>) =>
    link.handleUri({
      path: "/open",
      query: new URLSearchParams(params).toString(),
    });
  const good = {
    site: KNOWN,
    course: COURSE,
    lesson: LESSON,
    kind: "notes",
  };
  return {
    link,
    sites,
    log,
    open,
    good,
    signedIn,
    advance: (ms: number) => void (time += ms),
  };
}

describe("a vscode:// open link", () => {
  it("opens the lesson for a known site the learner is signed in to", async () => {
    const t = setup();
    await t.open(t.good);
    assert.deepEqual(t.log.opened, [
      { site: KNOWN, courseId: COURSE, lessonId: LESSON, kind: "notes" },
    ]);
    assert.equal(t.sites.active(), KNOWN);
    assert.deepEqual(t.log.confirms, []);
  });

  it("makes the link's site the active one, so the tree shows it", async () => {
    const t = setup({ known: [KNOWN, NEW], signedIn: [KNOWN, NEW] });
    await t.open({ ...t.good, site: NEW });
    assert.equal(t.sites.active(), NEW);
  });

  it("ignores any other address of the extension", async () => {
    const t = setup();
    await t.link.handleUri({ path: "/auth", query: "site=x&code=y" });
    await t.link.handleUri({ path: "/other", query: "" });
    assert.deepEqual(t.log.opened, []);
    assert.deepEqual(t.log.errors, []);
  });

  it("asks before adding an unknown site, and does nothing on No", async () => {
    const t = setup({ confirm: false });
    await t.open({ ...t.good, site: NEW });
    assert.deepEqual(t.log.confirms, [`Add ${NEW} and sign in?`]);
    assert.deepEqual(t.sites.list(), [KNOWN]);
    assert.deepEqual(t.log.signIns, []);
    assert.deepEqual(t.log.opened, []);
  });

  it("adds an unknown site on Yes, signs in, and opens the lesson once signed in", async () => {
    const t = setup();
    await t.open({ ...t.good, site: NEW });
    assert.deepEqual(t.sites.list(), [KNOWN, NEW]);
    assert.equal(t.sites.active(), NEW);
    assert.deepEqual(t.log.signIns, [NEW]);
    assert.deepEqual(t.log.opened, []); // not before the sign-in is done

    await t.link.resume(); // the sign-in link came back, but no token yet
    assert.deepEqual(t.log.opened, []);

    t.signedIn.add(NEW);
    await t.link.resume();
    assert.deepEqual(t.log.opened, [
      { site: NEW, courseId: COURSE, lessonId: LESSON, kind: "notes" },
    ]);
    await t.link.resume(); // once only
    assert.equal(t.log.opened.length, 1);
  });

  it("signs in first, without a question, when the site is known but signed out", async () => {
    const t = setup({ signedIn: [] });
    await t.open(t.good);
    assert.deepEqual(t.log.confirms, []);
    assert.deepEqual(t.log.signIns, [KNOWN]);
    assert.deepEqual(t.log.opened, []);
    t.signedIn.add(KNOWN);
    await t.link.resume();
    assert.equal(t.log.opened.length, 1);
  });

  it("forgets a lesson it was waiting to open after ten minutes", async () => {
    const t = setup({ signedIn: [] });
    await t.open(t.good);
    t.advance(10 * 60_000 + 1);
    t.signedIn.add(KNOWN);
    await t.link.resume();
    assert.deepEqual(t.log.opened, []);
  });

  it("normalises the site", async () => {
    const t = setup();
    await t.open({ ...t.good, site: "Learn.Example.com/some/path?x=1" });
    assert.equal(t.log.opened[0]?.site, KNOWN);
  });

  const bad: [string, Record<string, string>][] = [
    ["no site", { course: COURSE, lesson: LESSON, kind: "notes" }],
    [
      "a site that is not https",
      {
        site: "http://learn.example.com",
        course: COURSE,
        lesson: LESSON,
        kind: "notes",
      },
    ],
    [
      "a javascript site",
      {
        site: "javascript:alert(1)",
        course: COURSE,
        lesson: LESSON,
        kind: "notes",
      },
    ],
    [
      "a course that is not an id",
      { site: KNOWN, course: "../x", lesson: LESSON, kind: "notes" },
    ],
    [
      "a lesson that is not an id",
      { site: KNOWN, course: COURSE, lesson: "1 OR 1", kind: "notes" },
    ],
    [
      "a kind that is not notes or quiz",
      { site: KNOWN, course: COURSE, lesson: LESSON, kind: "video" },
    ],
    ["no kind", { site: KNOWN, course: COURSE, lesson: LESSON }],
    [
      "a lab link with no lab",
      { site: KNOWN, course: COURSE, lesson: LESSON, kind: "lab" },
    ],
    [
      "a lab that is not an id",
      {
        site: KNOWN,
        course: COURSE,
        lesson: LESSON,
        kind: "lab",
        lab: "../x",
      },
    ],
  ];
  for (const [name, params] of bad)
    it(`refuses a link with ${name}, with a plain message`, async () => {
      const t = setup();
      await t.open(params);
      assert.deepEqual(t.log.opened, []);
      assert.deepEqual(t.log.signIns, []);
      assert.equal(t.log.errors.length, 1);
      assert.deepEqual(t.sites.list(), [KNOWN]);
    });

  it("opens a lab by its id, once signed in", async () => {
    const lab = id();
    const t = setup({ signedIn: [] });
    await t.open({ ...t.good, kind: "lab", lab });
    t.signedIn.add(KNOWN);
    await t.link.resume();
    await t.link.resume();
    assert.deepEqual(t.log.opened, [
      {
        site: KNOWN,
        courseId: COURSE,
        lessonId: LESSON,
        kind: "lab",
        assignmentId: lab,
      },
    ]);
  });

  it("passes only the four things it checked, never a page path from the link", async () => {
    const t = setup();
    await t.open({
      ...t.good,
      next: "/admin",
      path: "/evil",
      page: "https://evil.example.com/x",
      quizAssignmentId: "../x",
    });
    assert.deepEqual(Object.keys(t.log.opened[0]!).sort(), [
      "courseId",
      "kind",
      "lessonId",
      "site",
    ]);
  });
});

describe("a Try it link", () => {
  const tryLink = (params: Record<string, string> = {}) => {
    const url = new URL(
      tryLinkUri("vscode://veolms.veolms", {
        site: KNOWN,
        courseId: COURSE,
        lessonId: LESSON,
        index: 1,
      }),
    );
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    return { path: url.pathname, query: url.search.slice(1) };
  };

  it("hands the code example to be placed, for a site the learner is signed in to", async () => {
    const t = setup();
    await t.link.handleUri(tryLink());
    assert.deepEqual(t.log.tried, [
      { site: KNOWN, courseId: COURSE, lessonId: LESSON, index: 1 },
    ]);
    assert.deepEqual(t.log.errors, []);
  });

  it("never opens a lesson, adds a site, asks a question or starts a sign-in", async () => {
    const t = setup();
    await t.link.handleUri(tryLink());
    await t.link.handleUri(tryLink({ site: NEW }));
    assert.deepEqual(t.log.opened, []);
    assert.deepEqual(t.log.confirms, []);
    assert.deepEqual(t.log.signIns, []);
    assert.deepEqual(t.sites.list(), [KNOWN]);
    assert.equal(t.sites.active(), KNOWN);
  });

  it("is refused, with a plain line, for a site that is not signed in", async () => {
    const t = setup({ signedIn: [] });
    await t.link.handleUri(tryLink());
    assert.deepEqual(t.log.tried, []);
    assert.deepEqual(t.log.signIns, []);
    assert.deepEqual(t.log.errors, [
      "Sign in to learn.example.com first, then press Try it again.",
    ]);
  });

  const hostile: [string, Record<string, string>][] = [
    ["a javascript site", { site: "javascript:alert(1)" }],
    ["a course that is not an id", { course: "../../x" }],
    ["a lesson with dots in front of its id", { lesson: `../${LESSON}` }],
    ["a block number below zero", { index: "-1" }],
    ["a block number with a fraction", { index: "1.5" }],
    ["a block number that is not a number", { index: "abc" }],
  ];
  for (const [name, params] of hostile)
    it(`is refused with ${name}: nothing is placed, one plain line is shown`, async () => {
      const t = setup();
      await t.link.handleUri(tryLink(params));
      assert.deepEqual(t.log.tried, []);
      assert.equal(t.log.errors.length, 1);
    });

  it("is refused for a site the learner did not add", async () => {
    const t = setup({ signedIn: [KNOWN, NEW] });
    await t.link.handleUri(tryLink({ site: NEW }));
    assert.deepEqual(t.log.tried, []);
    assert.equal(t.log.errors.length, 1);
  });

  it("is refused for any other site in a fixed-site build", async () => {
    const t = setup({ fixedSite: "https://procodrr.com", known: [] });
    await t.link.handleUri(tryLink({ site: "https://www.procodrr.com" }));
    assert.deepEqual(t.log.tried, []);
    assert.equal(t.log.errors.length, 1);
  });
});

describe("a link into the real panel", () => {
  function withPanel(lesson: Record<string, unknown>) {
    const outline = {
      course: { id: COURSE, title: "Node.js", slug: "node-js" },
      sections: [
        {
          id: id(),
          title: "Basics",
          lessons: [
            {
              id: LESSON,
              title: "Streams",
              slug: "3",
              locked: false,
              lockReason: null,
              done: false,
              hasNotes: true,
              quizAssignmentId: null,
              ...lesson,
            },
          ],
        },
      ],
    };
    const shown: string[] = [];
    const infos: string[] = [];
    const panel = createPanel({
      api: {
        apiBase: async (site: string) => `${site}/v1`,
        get: async (_s: string, _p: string, schema: z.ZodType) =>
          schema.parse(outline),
        post: async (_s: string, _p: string, schema: z.ZodType) =>
          schema.parse({ code: "the-code" }),
      } as never,
      createView: () => ({
        show: (html) => void shown.push(html),
        post: () => {},
        onMessage: () => {},
        onDidDispose: () => {},
      }),
      nonce: () => "N",
      platform: () => ({ name: "VSCODE", version: "1" }),
      openFile: async () => {},
      readLabFiles: async () => ({ files: [], ignoredEdits: false }),
      reportLabResult: () => {},
      runLab: async () => {},
      labResults: { get: () => undefined, onChange: () => () => {} },
      openLab: async () => {},
      openNative: async () => {},
      openSite: () => {},
      showInfo: (m) => void infos.push(m),
    });
    return { panel, shown, infos };
  }

  async function follow(
    t: ReturnType<typeof setup>,
    panel: ReturnType<typeof withPanel>["panel"],
    params: Record<string, string>,
  ) {
    await t.open(params);
    for (const args of t.log.opened) await panel.open(args);
  }

  it("shows the lock reason for a locked lesson and opens nothing", async () => {
    const t = setup();
    const p = withPanel({ locked: true, lockReason: "not_in_access" });
    await follow(t, p.panel, t.good);
    assert.deepEqual(p.infos, [lockMessage("not_in_access")]);
    assert.deepEqual(p.shown, []);
  });

  it("builds the page from the outline, not from the link", async () => {
    const t = setup();
    const p = withPanel({});
    await follow(t, p.panel, { ...t.good, next: "/admin", path: "/evil" });
    assert.equal(p.shown.length, 1);
    assert.ok(
      p.shown[0]!.includes(
        embedAddress(
          KNOWN,
          "the-code",
          "/learn/node-js/lecture-3?view=notes",
        ).replaceAll("&", "&amp;"),
      ),
    );
    assert.ok(!p.shown[0]!.includes("evil"));
    assert.ok(!p.shown[0]!.includes("admin"));
  });

  it("says so when the lesson has no quiz", async () => {
    const t = setup();
    const p = withPanel({});
    await follow(t, p.panel, { ...t.good, kind: "quiz" });
    assert.equal(p.infos.length, 1);
    assert.deepEqual(p.shown, []);
  });
});

describe("a link to a fixed-site extension", () => {
  const PRO = "https://procodrr.com";
  const fixed = (signedIn: string[] = []) =>
    setup({ fixedSite: PRO, known: [], signedIn });

  for (const site of ["https://www.procodrr.com", "http://procodrr.com"]) {
    it(`refuses ${site} without asking or opening`, async () => {
      const t = fixed([PRO]);
      await t.open({ ...t.good, site });
      assert.deepEqual(t.log.errors, [
        "This extension opens procodrr.com only.",
      ]);
      assert.deepEqual(t.log.confirms, []);
      assert.deepEqual(t.log.signIns, []);
      assert.deepEqual(t.log.opened, []);
    });
  }

  it("signs in to its own site without a question, then opens the quiz", async () => {
    const t = fixed();
    await t.open({ ...t.good, site: PRO, kind: "quiz" });
    assert.deepEqual(t.log.confirms, []);
    assert.deepEqual(t.log.signIns, [PRO]);
    t.signedIn.add(PRO);
    await t.link.resume();
    assert.deepEqual(t.log.opened, [
      { site: PRO, courseId: COURSE, lessonId: LESSON, kind: "quiz" },
    ]);
  });
});
