import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { editorLabFilesSchema, editorOutlineSchema } from "@veolms/contracts";

import { ApiError } from "../api.ts";
import { findLabFolders } from "../known-folders.ts";
import { META_DIR, labLocations } from "../lab-layout.ts";
import { createLabSetup } from "../lab-setup.ts";
import { LAB_STATE_FILE, readLabState } from "../lab-state.ts";
import { OpenFileError, sha256 } from "../local-fs.ts";

const SITE = "https://learn.example.com";
const uuid = () => crypto.randomUUID();

function lab(title: string, kind = "function") {
  return { assignmentId: uuid(), title, kind, done: false };
}
function outlineWith(
  labs: ReturnType<typeof lab>[],
  lockedLabs: ReturnType<typeof lab>[] = [],
  quiz = false,
) {
  const base = { hasNotes: false, quizAssignmentId: null, done: false };
  return editorOutlineSchema.parse({
    course: { id: uuid(), title: "Node JS", slug: "node-js" },
    sections: [
      {
        id: uuid(),
        title: "S",
        lessons: [
          {
            ...base,
            id: uuid(),
            title: "Intro",
            slug: "2",
            locked: false,
            lockReason: null,
            ...(quiz && { hasNotes: true, quizAssignmentId: uuid() }),
            labs,
          },
          {
            ...base,
            id: uuid(),
            title: "Later",
            slug: "3",
            locked: true,
            lockReason: "not_in_access",
            labs: lockedLabs,
          },
        ],
      },
    ],
  });
}

const VERSION = uuid();
function filesFor(
  assignmentId: string,
  extra: {
    editable?: { path: string; content: string }[];
    draft?: {
      files: { path: string; content: string }[];
      updatedAt: string;
    } | null;
  } = {},
) {
  return editorLabFilesSchema.parse({
    assignmentId,
    courseId: uuid(),
    lessonId: uuid(),
    title: "Sum",
    kind: "function",
    entry: { file: "index.js", name: "sum" },
    versionId: VERSION,
    editable: extra.editable ?? [
      { path: "index.js", content: "function sum(a, b) {\n}\n" },
    ],
    readOnly: [{ path: "spec.json", content: "{}" }],
    draft: extra.draft ? { versionId: VERSION, ...extra.draft } : null,
  });
}

describe("lab setup", () => {
  let top: string;
  let root: string;
  const made: string[] = [];
  after(async () => {
    for (const d of made) await rm(d, { recursive: true, force: true });
  });
  beforeEach(async () => {
    top = await mkdtemp(join(tmpdir(), "veolms-setup-"));
    made.push(top);
    root = await realpath(top);
  });

  function setup(reply: (id: string) => ReturnType<typeof filesFor>) {
    const ids: string[] = [];
    const notesCalls: string[] = [];
    const failNotes = new Set<string>();
    const api = {
      get: async (_site: string, path: string) => {
        if (path.endsWith("/notes")) {
          notesCalls.push(path);
          if (failNotes.has(path.split("/")[4]!))
            throw new ApiError(500, "boom");
          return {
            doc: { blocks: [{ type: "code", language: "js", code: "a();" }] },
            publishedAt: "2026-12-01T00:00:00.000Z",
          };
        }
        const id = path.split("/")[3]!;
        ids.push(id);
        return reply(id);
      },
    } as never;
    return { ...createLabSetup({ api }), ids, notesCalls, failNotes };
  }
  const oneLab = () => {
    const outline = outlineWith([lab("Sum")]);
    return [...labLocations(outline).values()][0]!;
  };

  it("first setup writes the starter and the read-only file, and the state", async () => {
    const location = oneLab();
    const { ensureLab } = setup((id) => filesFor(id));
    const out = await ensureLab(SITE, root, location);
    assert.equal(out.folder, join(root, "node-js", "02-intro", "lab-sum"));
    assert.equal(out.entryFile, join(out.folder, "index.js"));
    assert.deepEqual(out.skipped, []);
    assert.equal(out.made, true);
    const content = "function sum(a, b) {\n}\n";
    assert.equal(await readFile(out.entryFile, "utf8"), content);
    assert.equal(await readFile(join(out.folder, "spec.json"), "utf8"), "{}");
    const state = (await readLabState(out.folder))!;
    assert.equal(state.versionId, VERSION);
    assert.equal(state.syncedAt, null);
    assert.equal(state.kind, "function");
    assert.equal(state.entry, "index.js");
    assert.equal(state.lessonId, location.lesson.id);
    assert.deepEqual(state.files, { "index.js": sha256(content) });
    assert.deepEqual(state.readOnly, { "spec.json": sha256("{}") });
  });

  it("another account gets its own folder; the first one's is found again", async () => {
    const location = oneLab();
    const { ensureLab } = setup((id) => filesFor(id));
    const a = await ensureLab(SITE, root, location, "A");
    await writeFile(a.entryFile, "A's work");
    const b = await ensureLab(SITE, root, location, "B");
    assert.equal(b.folder, `${a.folder}-2`);
    assert.equal((await readLabState(b.folder))!.account, "B");
    assert.equal(await readFile(a.entryFile, "utf8"), "A's work");
    assert.equal((await ensureLab(SITE, root, location, "A")).folder, a.folder);
    // Signed out, the lab on disk still opens.
    assert.equal((await ensureLab(SITE, root, location)).folder, a.folder);
  });

  it("a folder from an older version gets its owner when it is opened, before anything is synced", async () => {
    const location = oneLab();
    const { ensureLab, ids } = setup((id) => filesFor(id));
    const old = await ensureLab(SITE, root, location);
    assert.equal((await readLabState(old.folder))!.account, undefined);
    await writeFile(old.entryFile, "A's work");
    assert.equal(
      (await ensureLab(SITE, root, location, "A")).folder,
      old.folder,
    );
    assert.equal((await readLabState(old.folder))!.account, "A");
    assert.equal(await readFile(old.entryFile, "utf8"), "A's work");
    assert.equal(ids.length, 1); // offline is fine: the site was not asked again
    const b = await ensureLab(SITE, root, location, "B");
    assert.equal(b.folder, `${old.folder}-2`);
  });

  it("an older folder still opens when its owner cannot be written down", async () => {
    const location = oneLab();
    const { ensureLab } = setup((id) => filesFor(id));
    const old = await ensureLab(SITE, root, location);
    const file = join(old.folder, META_DIR, LAB_STATE_FILE);
    await chmod(file, 0o444);
    try {
      const again = await ensureLab(SITE, root, location, "A");
      assert.equal(again.folder, old.folder);
    } finally {
      await chmod(file, 0o644);
    }
  });

  it("starts from the online draft", async () => {
    const { ensureLab } = setup((id) =>
      filesFor(id, {
        draft: {
          files: [
            { path: "index.js", content: "draft" },
            { path: "other.js", content: "x" },
          ],
          updatedAt: "2026-12-01T10:00:00.000Z",
        },
      }),
    );
    const out = await ensureLab(SITE, root, oneLab());
    assert.equal(await readFile(out.entryFile, "utf8"), "draft");
    await assert.rejects(readFile(join(out.folder, "other.js")));
    const state = (await readLabState(out.folder))!;
    assert.equal(state.syncedAt, "2026-12-01T10:00:00.000Z");
    assert.deepEqual(state.files, { "index.js": sha256("draft") });
  });

  it("keeps a file on disk that has no state as .local-backup", async () => {
    const location = oneLab();
    const folder = join(root, ...location.segments);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "index.js"), "mine");
    const { ensureLab } = setup((id) => filesFor(id));
    await ensureLab(SITE, root, location);
    assert.equal(
      await readFile(join(folder, "index.js"), "utf8"),
      "function sum(a, b) {\n}\n",
    );
    assert.equal(
      await readFile(join(folder, "index.js.local-backup"), "utf8"),
      "mine",
    );
  });

  it("a corrupt state file on an existing folder also keeps the local text", async () => {
    const location = oneLab();
    const folder = join(root, ...location.segments);
    await mkdir(join(folder, ".procodrr"), { recursive: true });
    await writeFile(join(folder, ".procodrr", "lab.json"), "{oops");
    await writeFile(join(folder, "index.js"), "mine");
    const { ensureLab } = setup((id) => filesFor(id));
    await ensureLab(SITE, root, location);
    assert.equal(
      await readFile(join(folder, "index.js.local-backup"), "utf8"),
      "mine",
    );
    assert.ok(await readLabState(folder));
  });

  it("setting up again calls no api and writes nothing", async () => {
    const location = oneLab();
    const { ensureLab, ids } = setup((id) => filesFor(id));
    const first = await ensureLab(SITE, root, location);
    await writeFile(first.entryFile, "edited");
    const again = await ensureLab(SITE, root, location);
    assert.equal(ids.length, 1);
    assert.equal(again.entryFile, first.entryFile);
    assert.ok(!again.made); // it may be behind the online draft
    assert.equal(await readFile(first.entryFile, "utf8"), "edited");
  });

  it("skips and reports unsafe starter paths, never writes them", async () => {
    const bad = [
      ".vscode/tasks.json",
      "a/b/c/d/e.js",
      "../x.js",
      "src/.hidden.js",
    ];
    const { ensureLab } = setup((id) => {
      const files = filesFor(id, {
        editable: [
          { path: "index.js", content: "ok" },
          { path: ".vscode/tasks.json", content: "{}" },
        ],
      });
      // The contract refuses "..", so the other bad paths are put in after parsing.
      files.editable.push(
        ...bad.slice(1).map((path) => ({ path, content: "x" })),
      );
      return files;
    });
    const out = await ensureLab(SITE, root, oneLab());
    assert.deepEqual(out.skipped.sort(), [...bad].sort());
    assert.deepEqual((await readdir(out.folder)).sort(), [
      ".procodrr",
      "index.js",
      "spec.json",
    ]);
    assert.deepEqual(Object.keys((await readLabState(out.folder))!.files), [
      "index.js",
    ]);
    assert.equal(await readFile(out.entryFile, "utf8"), "ok");
    await assert.rejects(readFile(join(root, "x.js")));
  });

  it("an unsafe entry file writes no state, and the next call tries again", async () => {
    let bad = true;
    const { ensureLab, ids } = setup((id) => {
      const files = filesFor(id);
      if (bad) {
        files.entry = { file: ".vscode/main.js" };
        files.editable = [{ path: ".vscode/main.js", content: "x" }];
      }
      return files;
    });
    const location = oneLab();
    await assert.rejects(ensureLab(SITE, root, location), OpenFileError);
    const folder = join(root, ...location.segments);
    assert.equal(await readLabState(folder), undefined);
    bad = false;
    const out = await ensureLab(SITE, root, location);
    assert.equal(ids.length, 2);
    assert.ok(await readLabState(out.folder));
  });

  it("an .mts entry is accepted", async () => {
    const { ensureLab } = setup((id) => {
      const files = filesFor(id);
      files.entry = { file: "index.mts" };
      files.editable = [{ path: "index.mts", content: "export {};\n" }];
      return files;
    });
    const out = await ensureLab(SITE, root, oneLab());
    assert.equal(out.entryFile, join(out.folder, "index.mts"));
    assert.deepEqual(out.skipped, []);
  });

  it("an entry that is a read-only starter file is accepted, and the state keeps it as the entry", async () => {
    const { ensureLab } = setup((id) => {
      const files = filesFor(id);
      files.entry = { file: "main.js" };
      files.editable = [{ path: "helper.js", content: "x" }];
      files.readOnly = [{ path: "main.js", content: "run();" }];
      return files;
    });
    const out = await ensureLab(SITE, root, oneLab());
    assert.equal(out.entryFile, join(out.folder, "main.js"));
    assert.equal(await readFile(out.entryFile, "utf8"), "run();");
    assert.equal((await readLabState(out.folder))!.entry, "main.js");
  });

  it("setupCourse: a lab whose entry is hidden is skipped with its title, the labs around it are set up", async () => {
    const outline = outlineWith([lab("A"), lab("B"), lab("C")]);
    const ids = [...labLocations(outline).keys()];
    const { setupCourse } = setup((id) => {
      const files = filesFor(id);
      if (id === ids[1]) files.entry = { file: "hidden.js" };
      return files;
    });
    const out = await setupCourse(SITE, root, outline);
    assert.equal(out.labs, 2);
    assert.equal(out.stopped, false);
    assert.equal(out.skipped.length, 1);
    assert.match(out.skipped[0]!, /^B: could not be set up \(.*main file/);
    const found = await findLabFolders(root);
    assert.equal(found.length, 2);
  });

  it("two labs on one folder name get their own folders, and the first is untouched", async () => {
    const first = oneLab();
    const second = { ...first, assignmentId: uuid() };
    const { ensureLab, ids } = setup((id) => filesFor(id));
    const a = await ensureLab(SITE, root, first);
    await writeFile(a.entryFile, "edited");
    const stateBefore = await readFile(
      join(a.folder, ".procodrr", "lab.json"),
      "utf8",
    );
    const b = await ensureLab(SITE, root, second);
    assert.equal(b.folder, `${a.folder}-2`);
    assert.equal(await readFile(a.entryFile, "utf8"), "edited");
    assert.equal(
      await readFile(join(a.folder, ".procodrr", "lab.json"), "utf8"),
      stateBefore,
    );
    assert.equal(
      (await readLabState(b.folder))!.assignmentId,
      second.assignmentId,
    );
    // Both are found again where they are, with no new calls.
    assert.equal((await ensureLab(SITE, root, first)).folder, a.folder);
    assert.equal((await ensureLab(SITE, root, second)).folder, b.folder);
    assert.equal(ids.length, 2);
  });

  it("the same lab on another site gets its own folder", async () => {
    const location = oneLab();
    const { ensureLab } = setup((id) => filesFor(id));
    const a = await ensureLab(SITE, root, location);
    const b = await ensureLab("https://other.example.com", root, location);
    assert.equal(b.folder, `${a.folder}-2`);
  });

  it("setupCourse sets up only function and node labs of unlocked lessons", async () => {
    const outline = outlineWith(
      [lab("A"), lab("B", "node"), lab("W", "web")],
      [lab("L")],
    );
    const { setupCourse, ids } = setup((id) => filesFor(id));
    const out = await setupCourse(SITE, root, outline);
    assert.equal(out.labs, 2);
    assert.deepEqual(ids, [...labLocations(outline).keys()]);
  });

  it("setupCourse also writes the examples of each unlocked quiz lesson, after the labs", async () => {
    const outline = outlineWith([lab("A")], [], true);
    const { setupCourse, ids, notesCalls } = setup((id) => filesFor(id));
    const out = await setupCourse(SITE, root, outline);
    assert.equal(out.labs, 1);
    assert.equal(out.examples, 1);
    assert.equal(ids.length, 1);
    assert.equal(notesCalls.length, 1);
    assert.equal(
      await readFile(
        join(root, "node-js", "02-intro", "examples", "01-example.js"),
        "utf8",
      ),
      "a();",
    );
  });

  describe("with three quiz lessons", () => {
    const quizzes = () => {
      const base = { slug: "1", locked: false, lockReason: null, done: false };
      const lessons = ["Q1", "Q2", "Q3"].map((title, i) => ({
        ...base,
        id: uuid(),
        title,
        slug: String(i + 1),
        hasNotes: true,
        quizAssignmentId: uuid(),
        labs: i === 0 ? [lab("A")] : [],
      }));
      return {
        lessons,
        outline: editorOutlineSchema.parse({
          course: { id: uuid(), title: "Node JS", slug: "node-js" },
          sections: [{ id: uuid(), title: "S", lessons }],
        }),
      };
    };

    it("a notes error on one quiz is reported, and the labs and the other examples stay", async () => {
      const { outline, lessons } = quizzes();
      const { setupCourse, failNotes } = setup((id) => filesFor(id));
      failNotes.add(lessons[1]!.id);
      const out = await setupCourse(SITE, root, outline);
      assert.equal(out.labs, 1);
      assert.equal(out.examples, 2);
      assert.equal(out.stopped, false);
      assert.deepEqual(out.skipped, ["Q2: code examples could not be fetched"]);
      await readFile(
        join(root, "node-js", "01-q1", "examples", "01-example.js"),
        "utf8",
      );
      await readFile(
        join(root, "node-js", "03-q3", "examples", "01-example.js"),
        "utf8",
      );
      await assert.rejects(readdir(join(root, "node-js", "02-q2")));
    });

    it("reports each item, and stops before the next one when cancelled", async () => {
      const { outline } = quizzes();
      const { setupCourse } = setup((id) => filesFor(id));
      const said: string[] = [];
      const full = await setupCourse(SITE, root, outline, {
        report: (m) => void said.push(m),
      });
      assert.equal(full.stopped, false);
      assert.deepEqual(said, [
        "Lab 1 of 1",
        "Code examples 1 of 3",
        "Code examples 2 of 3",
        "Code examples 3 of 3",
      ]);
      // After the labs and one example: stopped, nothing more written.
      const root2 = await realpath(
        await mkdtemp(join(tmpdir(), "veolms-setup-")),
      );
      made.push(root2);
      let asked = 0;
      const early = await setup((id) => filesFor(id)).setupCourse(
        SITE,
        root2,
        outline,
        {
          cancelled: () => ++asked > 2,
        },
      );
      assert.equal(early.stopped, true);
      assert.equal(early.labs, 1);
      assert.equal(early.examples, 1);
    });
  });

  it("finds lab folders by their marker, wherever they sit under the root", async () => {
    const { ensureLab } = setup((id) => filesFor(id));
    const out = await ensureLab(SITE, root, oneLab());
    await mkdir(join(root, "plain", "folder"), { recursive: true });
    const found = await findLabFolders(root);
    assert.deepEqual(
      found.map((f) => f.folder),
      [out.folder],
    );
    assert.equal(found[0]!.state.kind, "function");
  });
});
