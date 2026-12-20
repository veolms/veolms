import assert from "node:assert/strict";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { editorOutlineSchema } from "@veolms/contracts";

import { WrongAccountError } from "../api.ts";
import { labLocations } from "../lab-layout.ts";
import { createLabSetup } from "../lab-setup.ts";
import {
  createDownloadNotes,
  downloadLine,
  downloadSection,
  resumeSection,
  sectionItems,
} from "../offline-pack.ts";

const uuid = () => crypto.randomUUID();
const lab = (title: string, kind = "function") => ({
  assignmentId: uuid(),
  title,
  kind,
  done: false,
});
const lesson = (title: string, over: Record<string, unknown> = {}) => ({
  id: uuid(),
  title,
  slug: "1",
  locked: false,
  lockReason: null,
  done: false,
  hasNotes: false,
  quizAssignmentId: null,
  ...over,
});
const S1 = uuid();
const S2 = uuid();
const A = lab("Sum");
const B = lab("Pipe", "node");
const WEB = lab("Page", "web");
const LOCKED_LAB = lab("Secret");
const OTHER_SECTION_LAB = lab("Elsewhere");
const outline = editorOutlineSchema.parse({
  course: { id: uuid(), title: "Node JS", slug: "node-js" },
  sections: [
    {
      id: S1,
      title: "One",
      lessons: [
        lesson("Intro", { hasNotes: true, labs: [A, WEB] }),
        lesson("Streams", { slug: "2", hasNotes: true, labs: [B] }),
        lesson("Plain", { slug: "3", labs: [] }),
        lesson("Later", {
          slug: "4",
          locked: true,
          lockReason: "not_in_access",
          hasNotes: true,
          labs: [LOCKED_LAB],
        }),
      ],
    },
    {
      id: S2,
      title: "Two",
      lessons: [
        lesson("Other", {
          slug: "5",
          hasNotes: true,
          labs: [OTHER_SECTION_LAB],
        }),
      ],
    },
  ],
});

function fakes(over: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const deps = {
    ensureLab: async (l: { lab: { title: string } }) =>
      void calls.push(`lab:${l.lab.title}`),
    prefetchSuite: async (id: string) => (calls.push(`suite:${id}`), true),
    sealingKey: async () => void calls.push("key"),
    saveNotes: async (id: string) => (calls.push(`notes:${id}`), true),
    saveOutline: async () => void calls.push("outline"),
    ...over,
  };
  return { deps: deps as Parameters<typeof downloadSection>[0], calls };
}

describe("sectionItems", () => {
  it("lists only unlocked lessons of that section: local labs, lessons with notes", () => {
    const items = sectionItems(outline, S1);
    assert.deepEqual(
      items.labs.map((l) => l.lab.title),
      ["Sum", "Pipe"],
    );
    assert.deepEqual(
      items.notes.map((n) => n.title),
      ["Intro", "Streams"],
    );
  });
  it("knows nothing of another section or an unknown id", () => {
    assert.deepEqual(
      sectionItems(outline, S2).labs.map((l) => l.lab.title),
      ["Elsewhere"],
    );
    assert.deepEqual(sectionItems(outline, uuid()), { labs: [], notes: [] });
  });
});

describe("downloadSection", () => {
  it("counts what it saved, and always saves the outline", async () => {
    const { deps, calls } = fakes();
    const out = await downloadSection(deps, sectionItems(outline, S1));
    assert.deepEqual(out, { labs: 2, notes: 2, failed: [], stopped: false });
    assert.equal(calls.at(-1), "outline");
    assert.ok(calls.includes(`suite:${A.assignmentId}`));
  });

  it("lists a failing lab or note by title and goes on", async () => {
    const { deps, calls } = fakes({
      ensureLab: async (l: { lab: { title: string } }) => {
        if (l.lab.title === "Sum") throw new Error("boom");
      },
      prefetchSuite: async (id: string) => id !== B.assignmentId,
      saveNotes: async () => false,
    });
    const out = await downloadSection(deps, sectionItems(outline, S1));
    assert.deepEqual(out.failed, ["Sum", "Pipe", "Intro", "Streams"]);
    assert.equal(out.labs, 0);
    assert.equal(out.notes, 0);
    assert.equal(calls.at(-1), "outline");
  });

  it("stops when cancelled, and still saves the outline", async () => {
    let n = 0;
    const { deps, calls } = fakes({ cancelled: () => ++n > 1 });
    const out = await downloadSection(deps, sectionItems(outline, S1));
    assert.equal(out.stopped, true);
    assert.equal(out.labs, 1);
    assert.equal(calls.at(-1), "outline");
  });

  it("stops at once and saves nothing more when the account changed", async () => {
    let same = true;
    const { deps, calls } = fakes({
      sameAccount: async () => same,
      ensureLab: async () => {
        same = false;
      },
    });
    const out = await downloadSection(deps, sectionItems(outline, S1));
    assert.equal(out.stopped, true);
    assert.equal(calls.filter((c) => c.startsWith("suite:")).length, 1);
    assert.equal(
      out.labs,
      1,
      "the lab in flight finished; the next never started",
    );
    assert.ok(!calls.some((c) => c.startsWith("notes:") || c === "outline"));
  });

  it("writes a server-sent bad file path nowhere, and says the lab was fine", async () => {
    const top = await mkdtemp(join(tmpdir(), "veolms-pack-"));
    cleanup.push(top);
    const root = await realpath(top);
    const bad = [
      "../x.js",
      "/abs.js",
      "C:/win.js",
      "C:\\win.js",
      "a/../../y.js",
    ];
    const setup = createLabSetup({
      api: {
        get: async (_s: string, path: string) => {
          if (path.endsWith("/sealing-key"))
            throw new Error("no key in this test");
          return {
            assignmentId: A.assignmentId,
            courseId: uuid(),
            lessonId: uuid(),
            title: "Sum",
            kind: "function",
            entry: { file: "index.js", name: "sum" },
            versionId: uuid(),
            editable: [
              { path: "index.js", content: "ok" },
              ...bad.map((path) => ({ path, content: "evil" })),
            ],
            readOnly: [],
            draft: null,
          };
        },
      } as never,
    });
    const location = labLocations(outline).get(A.assignmentId)!;
    const skipped: string[] = [];
    const { deps } = fakes({
      ensureLab: async (l: typeof location) =>
        skipped.push(
          ...(await setup.ensureLab("https://s.test", root, l)).skipped,
        ),
    });
    await downloadSection(deps, { labs: [location], notes: [] });
    assert.deepEqual(skipped.sort(), [...bad].sort());
    assert.deepEqual(await readdir(root), ["node-js"]);
    const all = await readdir(root, { recursive: true });
    assert.ok(
      all.every((f) => !/(^|[\\/])(win|abs|x|y)\.js$/.test(f)),
      all.join(),
    );
  });
});

const cleanup: string[] = [];
after(async () => {
  for (const d of cleanup) await rm(d, { recursive: true, force: true });
});

describe("downloadLine", () => {
  const r = { labs: 4, notes: 3, failed: [] as string[], stopped: false };
  it("says what is ready", () => {
    assert.equal(downloadLine(r), "Saved for offline · 4 labs, 3 notes");
    assert.equal(
      downloadLine({ ...r, labs: 1, notes: 1 }),
      "Saved for offline · 1 lab, 1 note",
    );
  });
  it("counts what could not be downloaded", () => {
    assert.equal(
      downloadLine({ ...r, failed: ["Sum"] }),
      "Could not download 1 item",
    );
    assert.equal(
      downloadLine({ ...r, failed: ["Sum", "Pipe"] }),
      "Could not download 2 items",
    );
  });
  it("says how to finish a stopped download", () => {
    assert.equal(
      downloadLine({ ...r, stopped: true }),
      "Download stopped. Press Download for offline again to finish.",
    );
  });
});

describe("download results are per account", () => {
  const r = { labs: 1, notes: 1, failed: ["Sum"], stopped: false };
  it("shows A's result to A only: B signing in clears it", () => {
    const notes = createDownloadNotes();
    notes.set("https://s.test", "alice", "sec", r);
    assert.equal(notes.get("https://s.test", "sec"), r);
    notes.accountChanged("https://s.test");
    assert.equal(notes.get("https://s.test", "sec"), undefined);
  });
  it("a result of B replaces A's even when no change was announced", () => {
    const notes = createDownloadNotes();
    notes.set("https://s.test", "alice", "sec", r);
    notes.set("https://s.test", "bob", "other", r);
    assert.equal(notes.get("https://s.test", "sec"), undefined);
    assert.equal(notes.get("https://s.test", "other"), r);
  });
});

describe("a section download resumed after the window reloaded", () => {
  const action = {
    kind: "section" as const,
    site: "https://s.test",
    courseId: "c",
    sectionId: "s",
    account: "alice",
  };
  it("goes on for the same account", async () => {
    assert.equal(await resumeSection(action, async () => "alice"), true);
  });
  it("is dropped for another account or nobody", async () => {
    assert.equal(await resumeSection(action, async () => "bob"), false);
    assert.equal(await resumeSection(action, async () => undefined), false);
  });
});

describe("ensureLab and the account", () => {
  it("asks the site as that account, and writes no lab when the account changed", async () => {
    const top = await mkdtemp(join(tmpdir(), "veolms-pack-"));
    cleanup.push(top);
    const root = await realpath(top);
    const seen: unknown[] = [];
    const setup = createLabSetup({
      api: {
        get: async (_s: string, _p: string, _schema: unknown, who?: string) => {
          seen.push(who);
          throw new WrongAccountError("https://s.test");
        },
      } as never,
    });
    const location = labLocations(outline).get(A.assignmentId)!;
    await assert.rejects(
      setup.ensureLab("https://s.test", root, location, "alice"),
      WrongAccountError,
    );
    assert.deepEqual(seen, ["alice"]);
    assert.ok(
      (await readdir(root, { recursive: true })).every(
        (f) => !f.endsWith("lab.json"),
      ),
    );
  });
});
