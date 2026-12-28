import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { ApiError, WrongAccountError } from "../api.ts";
import { sha256 } from "../local-fs.ts";
import { collectCodeBlocks } from "../quiz-examples.ts";
import {
  createNotes,
  noteFileName,
  SAVED_COPY_LINE,
  startReading,
} from "../notes.ts";
import { parseTryLink } from "../try-link.ts";
import { lessonNoteDocSchema } from "@veolms/contracts";
import { noteToMarkdown } from "@veolms/lesson-notes";

const SITE = "https://s.test";
const BASE = "vscode://procodrr.procodrr";
const COURSE = crypto.randomUUID();
const LESSON = crypto.randomUUID();
const args = { site: SITE, courseId: COURSE, lessonId: LESSON };

const code = (c: string, extra: object = {}) => ({
  type: "code",
  language: "javascript",
  caption: [],
  wrap: false,
  code: c,
  ...extra,
});
const para = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const docOf = (...blocks: unknown[]) => ({ schemaVersion: 1, blocks });

const outline = {
  course: { id: COURSE, title: "Node JS", slug: "node-js" },
  sections: [
    {
      lessons: [
        { id: LESSON, title: "Streams", slug: "3", locked: false },
        { id: crypto.randomUUID(), title: "Other", slug: "4", locked: false },
      ],
    },
  ],
} as never;

const made: string[] = [];
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true });
});

/** A site that answers with `notes`, or fails the way `fail` says. */
function setup(
  opts: {
    doc?: unknown;
    fail?: () => unknown;
    account?: () => string | undefined;
    root?: boolean;
    outlineFails?: boolean;
  } = {},
) {
  const state = {
    doc: opts.doc ?? docOf(code("one();"), para("hi"), code("two();")),
    fail: opts.fail as (() => unknown) | undefined,
    account: "alice" as string | undefined,
  };
  const calls: unknown[][] = [];
  return {
    state,
    calls,
    async build() {
      const top = await mkdtemp(join(tmpdir(), "veolms-notes-"));
      made.push(top);
      const dir = await realpath(top);
      const storage = join(dir, "storage");
      const root = join(dir, "work");
      const notes = createNotes({
        api: {
          get: async (...a: unknown[]) => {
            calls.push(a);
            const failure = state.fail?.();
            if (failure) throw failure;
            return { doc: state.doc, publishedAt: "2026-12-01T00:00:00.000Z" };
          },
        } as never,
        who: async () => (opts.account ? opts.account() : state.account),
        outline: async () => {
          if (opts.outlineFails) throw new ApiError(0, "offline");
          return outline;
        },
        courseRoot: () => (opts.root === false ? undefined : root),
        storageRoot: storage,
        linkBase: BASE,
        log: () => {},
      });
      return { notes, dir, storage, root };
    },
  };
}

const links = (markdown: string) =>
  [...markdown.matchAll(/\[Try it\]\(<([^>]+)>\)/g)].map((m) => m[1]!);

describe("opening a lesson's notes", () => {
  it("renders the notes with one Try it link for each code example", async () => {
    const { notes } = await setup().build();
    const out = (await notes.open(args)) as { markdown: string };
    assert.match(out.markdown, /two\(\);/);
    const found = links(out.markdown).map((l) => parseTryLink(l, [SITE]));
    assert.deepEqual(
      found.map((f) => f && [f.site, f.courseId, f.lessonId, f.index]),
      [
        [SITE, COURSE, LESSON, 0],
        [SITE, COURSE, LESSON, 1],
      ],
    );
  });

  it("names the document after the lesson, not its id", async () => {
    const { notes } = await setup().build();
    const out = (await notes.open(args)) as { name: string };
    assert.equal(out.name, "Streams");
  });

  it("falls back to Notes when the lesson's title cannot be read", async () => {
    const { notes } = await setup({ outlineFails: true }).build();
    const out = (await notes.open(args)) as { markdown: string; name: string };
    assert.match(out.markdown, /two\(\);/);
    assert.equal(out.name, "Notes");
  });

  it("names the saved copy after the lesson too", async () => {
    const t = setup();
    const { notes } = await t.build();
    await notes.open(args);
    t.state.fail = () => new ApiError(0, "offline");
    const out = (await notes.open(args)) as { name: string };
    assert.equal(out.name, "Streams");
  });

  it("asks the site as the account that is signed in now", async () => {
    const t = setup();
    const { notes } = await t.build();
    await notes.open(args);
    assert.equal(t.calls.length, 1);
    assert.equal(t.calls[0]![1], `/courses/${COURSE}/lessons/${LESSON}/notes`);
    assert.equal(t.calls[0]![3], "alice");
  });

  it("links a quiz block to the lesson's quiz", async () => {
    const t = setup({ doc: docOf(para("a"), { type: "quiz", id: "q" }) });
    const { notes } = await t.build();
    const out = (await notes.open(args)) as { markdown: string };
    const quiz = /\[Take the quiz\]\(<([^>]+)>\)/.exec(out.markdown)?.[1];
    assert.ok(quiz);
    const url = new URL(quiz);
    assert.equal(url.pathname, "/open");
    assert.equal(url.searchParams.get("kind"), "quiz");
    assert.equal(url.searchParams.get("lesson"), LESSON);
  });

  it("keeps a saved copy for this account, and shows it when the site cannot be reached", async () => {
    const t = setup();
    const { notes, storage } = await t.build();
    const online = (await notes.open(args)) as { markdown: string };
    const hash = sha256(`alice\n${SITE}\n${LESSON}`);
    assert.equal(
      await readFile(join(storage, "notes", `${hash}.md`), "utf8"),
      online.markdown,
    );

    t.state.fail = () => new ApiError(0, "Could not reach");
    const offline = (await notes.open(args)) as { markdown: string };
    assert.equal(offline.markdown, `${SAVED_COPY_LINE}\n\n${online.markdown}`);
    assert.equal(
      SAVED_COPY_LINE,
      "Saved copy. Connect to the internet to see the newest notes.",
    );
  });

  it("says the notes need the internet the first time when there is no copy", async () => {
    const t = setup({ fail: () => new ApiError(0, "Could not reach") });
    const { notes, storage } = await t.build();
    assert.deepEqual(await notes.open(args), {
      message: "These notes need the internet the first time.",
    });
    await assert.rejects(stat(join(storage, "notes")));
  });

  it("never shows one account's saved copy to another", async () => {
    const t = setup();
    const { notes } = await t.build();
    await notes.open(args);
    t.state.account = "bob";
    t.state.fail = () => new ApiError(0, "Could not reach");
    assert.deepEqual(await notes.open(args), {
      message: "These notes need the internet the first time.",
    });
  });

  it("drops an answer that arrives after the account changed, and keeps no copy", async () => {
    let calls = 0;
    const t = setup({ account: () => (++calls <= 1 ? "alice" : "bob") });
    const { notes, storage } = await t.build();
    assert.equal(await notes.open(args), undefined);
    await assert.rejects(stat(join(storage, "notes")));
  });

  it("drops the answer of a call the api refused because the account changed", async () => {
    const t = setup({ fail: () => new WrongAccountError(SITE) });
    const { notes } = await t.build();
    assert.equal(await notes.open(args), undefined);
  });

  it("asks to sign in, without calling the site, when signed out", async () => {
    const t = setup();
    t.state.account = undefined;
    const { notes } = await t.build();
    assert.deepEqual(await notes.open(args), {
      message: "Sign in to read these notes.",
    });
    assert.deepEqual(t.calls, []);
  });

  it("says plainly when the lesson has no notes or the site said no", async () => {
    const t = setup({ fail: () => new ApiError(404, "gone") });
    const { notes } = await t.build();
    assert.deepEqual(await notes.open(args), {
      message: "This lesson has no notes.",
    });
    t.state.fail = () => new ApiError(500, "boom");
    assert.deepEqual(await notes.open(args), {
      message: "The notes could not be opened.",
    });
  });
});

describe("Try it links match the code examples", () => {
  const text = (value: string) => ({ type: "text", text: value });
  const item = (value: string, children: unknown[]) => ({
    type: "listItem",
    content: [text(value)],
    children,
  });

  it("number the blocks the way collectCodeBlocks does, in every nested place", () => {
    // Through the schema, as the api hands it over: keys come in the contract's order.
    const doc = lessonNoteDocSchema.parse({
      schemaVersion: 1,
      blocks: [
        code("c0"),
        {
          type: "heading",
          level: 2,
          id: "h1",
          toggle: false,
          content: [text("H")],
          children: [code("c1")],
        },
        {
          type: "toggle",
          open: false,
          summary: [text("S")],
          children: [code("c2")],
        },
        { type: "quote", content: [text("q")], children: [code("c3")] },
        {
          type: "callout",
          icon: "🍵",
          color: "blue_background",
          gap: 8,
          content: [text("c")],
          children: [code("c4")],
        },
        {
          type: "bulletList",
          items: [item("a", [code("c5")]), item("b", [code("c6")])],
        },
        { type: "orderedList", items: [item("a", [code("c7")])] },
        {
          type: "todoList",
          items: [{ ...item("a", [code("c8")]), checked: false }],
        },
        {
          type: "columns",
          widths: [0.5, 0.5],
          gap: 16,
          stackOrder: "normal",
          columns: [
            { type: "column", children: [code("c9")] },
            { type: "column", children: [code("c10")] },
          ],
        },
        {
          type: "idea",
          id: "i1",
          question: [text("Q")],
          children: [code("c11")],
          deeper: [code("c12")],
        },
        code(""),
        code("c13"),
      ],
    });
    const blocks = collectCodeBlocks(doc);
    assert.equal(blocks.length, 14);
    const markdown = noteToMarkdown(doc, {
      tryIt: (i) => `try-${i}`,
      quiz: () => null,
    });
    // text, number, text, number, ...: the code of block i is in the text just before link i.
    const parts = markdown.split(/\[Try it\]\(<try-(\d+)>\)/);
    assert.deepEqual(
      parts.filter((_, i) => i % 2 === 1).map(Number),
      blocks.map((_, i) => i),
    );
    blocks.forEach((block, i) =>
      // Quotes and list items put marks in front of the code, so look for the word.
      assert.match(
        parts[i * 2]!,
        new RegExp(`\\b${block.code}\\b`),
        `block ${i}`,
      ),
    );
  });
});

describe("Try it", () => {
  const link = (index: number) => ({ ...args, index });
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup({
      doc: docOf(code("one();"), code("two();", { fileName: "two.js" })),
    });
  });

  it("puts the example in the course's lesson folder and gives its address", async () => {
    const { notes, root } = await t.build();
    const out = (await notes.tryIt(link(1))) as {
      file: string;
      folder: string;
    };
    const folder = join(root, "node-js", "03-streams", "examples");
    assert.deepEqual(out, { file: join(folder, "two.js"), folder });
    assert.equal(await readFile(out.file, "utf8"), "two();");
    assert.deepEqual((await readdir(folder)).sort(), [".procodrr", "two.js"]);
    const marker = JSON.parse(
      await readFile(join(folder, ".procodrr", "examples.json"), "utf8"),
    );
    assert.deepEqual(marker, { files: { "two.js": sha256("two();") } });
  });

  it("names an example without a name of its own by its place in the notes", async () => {
    const { notes } = await t.build();
    const out = (await notes.tryIt(link(0))) as { file: string };
    assert.match(out.file, /01-example\.js$/);
  });

  it("keeps what the marker knew of the other examples", async () => {
    const { notes } = await t.build();
    const a = (await notes.tryIt(link(0))) as { folder: string };
    await notes.tryIt(link(1));
    const marker = JSON.parse(
      await readFile(join(a.folder, ".procodrr", "examples.json"), "utf8"),
    );
    assert.deepEqual(Object.keys(marker.files).sort(), [
      "01-example.js",
      "two.js",
    ]);
  });

  it("never overwrites a file the learner changed, but follows the notes while it is untouched", async () => {
    const { notes } = await t.build();
    const first = (await notes.tryIt(link(1))) as { file: string };
    await writeFile(first.file, "mine");
    t.state.doc = docOf(
      code("one();"),
      code("two v2();", { fileName: "two.js" }),
    );
    const again = (await notes.tryIt(link(1))) as { file: string };
    assert.equal(again.file, first.file);
    assert.equal(await readFile(first.file, "utf8"), "mine");

    const other = (await notes.tryIt(link(0))) as { file: string };
    t.state.doc = docOf(
      code("one v2();"),
      code("two v2();", { fileName: "two.js" }),
    );
    await notes.tryIt(link(0));
    assert.equal(await readFile(other.file, "utf8"), "one v2();");
  });

  it("a double click gives the same file twice, without an error", async () => {
    const { notes } = await t.build();
    const [a, b] = await Promise.all([
      notes.tryIt(link(1)),
      notes.tryIt(link(1)),
    ]);
    assert.ok(a && "file" in a);
    assert.deepEqual(b, a);
    assert.equal(await readFile(a.file, "utf8"), "two();");
  });

  it("does nothing for a block that is not in the notes", async () => {
    const { notes, root, storage, dir } = await t.build();
    assert.equal(await notes.tryIt(link(2)), undefined);
    assert.equal(await notes.tryIt(link(98)), undefined);
    assert.equal(await notes.tryIt(link(99)), undefined);
    assert.deepEqual(await readdir(dir), []);
    void root;
    void storage;
  });

  it("writes a hostile file name from the notes only as a plain name inside the folder", async () => {
    t.state.doc = docOf(code("evil();", { fileName: "../../evil.js" }));
    const { notes, root, dir } = await t.build();
    const out = (await notes.tryIt(link(0))) as {
      file: string;
      folder: string;
    };
    assert.equal(out.file, join(out.folder, "01-evil.js"));
    assert.ok(out.file.startsWith(root));
    assert.deepEqual((await readdir(dir)).sort(), ["work"]);
  });

  it("uses the app's own folder when the course was not set up on this computer", async () => {
    t = setup({ doc: docOf(code("one();")), root: false });
    const { notes, storage } = await t.build();
    const out = (await notes.tryIt(link(0))) as {
      file: string;
      folder: string;
    };
    assert.equal(
      out.folder,
      join(storage, "examples", sha256(SITE).slice(0, 16), COURSE, LESSON),
    );
    assert.equal(await readFile(out.file, "utf8"), "one();");
    assert.ok(
      (await stat(join(out.folder, ".procodrr", "examples.json"))).isFile(),
    );
  });

  it("uses the app's own folder too when the course's outline cannot be read", async () => {
    t = setup({ doc: docOf(code("one();")), outlineFails: true });
    const { notes, storage } = await t.build();
    const out = (await notes.tryIt(link(0))) as { folder: string };
    assert.ok(out.folder.startsWith(join(storage, "examples")));
  });

  it("uses the saved notes when the site cannot be reached", async () => {
    const { notes } = await t.build();
    await notes.open(args);
    t.state.fail = () => new ApiError(0, "Could not reach");
    const out = (await notes.tryIt(link(1))) as { file: string };
    assert.equal(await readFile(out.file, "utf8"), "two();");
  });

  it("says the notes need the internet when there is no saved copy", async () => {
    t = setup({ fail: () => new ApiError(0, "Could not reach") });
    const { notes, dir } = await t.build();
    assert.deepEqual(await notes.tryIt(link(0)), {
      message: "These notes need the internet the first time.",
    });
    assert.deepEqual(await readdir(dir), []);
  });

  it("writes nothing when the account changed while the notes were coming", async () => {
    let calls = 0;
    t = setup({ account: () => (++calls <= 1 ? "alice" : "bob") });
    const { notes, dir } = await t.build();
    assert.equal(await notes.tryIt(link(0)), undefined);
    assert.deepEqual(await readdir(dir), []);
  });

  it("writes nothing when signed out", async () => {
    t.state.account = undefined;
    const { notes, dir } = await t.build();
    assert.deepEqual(await notes.tryIt(link(0)), {
      message: "Sign in to read these notes.",
    });
    assert.deepEqual(await readdir(dir), []);
  });
});

describe("a note's file name", () => {
  it("keeps a plain title, letters of any language included", () => {
    assert.equal(noteFileName("Streams and pipes"), "Streams and pipes");
    assert.equal(noteFileName("स्ट्रीम्स 2"), "स्ट्रीम्स 2");
  });

  it("drops what a file name cannot hold and squeezes spaces", () => {
    assert.equal(
      noteFileName('  a/b\\c:d*e?f"g<h>i|j \n k  '),
      "a b c d e f g h i j k",
    );
    assert.equal(noteFileName("What is a promise?..."), "What is a promise");
  });

  it("is never empty and never long", () => {
    assert.equal(noteFileName(""), "Notes");
    assert.equal(noteFileName(' /\\:*?"<>| '), "Notes");
    assert.equal(noteFileName("x".repeat(200)).length, 60);
  });
});

describe("opening the reading view", () => {
  const fake = (quiz: boolean, leave?: () => Promise<void>) => {
    const calls: string[] = [];
    return {
      calls,
      deps: {
        endQuiz: () => {
          calls.push("endQuiz");
          return quiz;
        },
        focus: {
          leave:
            leave ??
            (async () => {
              calls.push("leave");
            }),
        },
        log: (line: string) => calls.push(`log ${line}`),
      },
    };
  };

  it("ends a quiz on screen together with the focus mode that quiz set up", async () => {
    const t = fake(true);
    await startReading(t.deps);
    assert.deepEqual(t.calls, ["endQuiz", "leave"]);
  });

  it("leaves the focus mode of a lab alone", async () => {
    const t = fake(false);
    await startReading(t.deps);
    assert.deepEqual(t.calls, ["endQuiz"]);
  });

  it("still lets the notes open when focus mode could not be left", async () => {
    const t = fake(true, () => Promise.reject(new Error("no")));
    await startReading(t.deps);
    assert.equal(t.calls[0], "endQuiz");
    assert.match(t.calls[1]!, /^log .*no/);
  });
});

describe("saving a lesson's notes for offline", () => {
  it("writes the copy that opening reads when the site cannot be reached, and shows nothing", async () => {
    const t = setup();
    const { notes } = await t.build();
    assert.equal(await notes.save(args), true);
    t.state.fail = () => new ApiError(0, "Could not reach");
    const offline = (await notes.open(args)) as { markdown: string };
    assert.ok(offline.markdown.startsWith(SAVED_COPY_LINE));
    assert.ok(offline.markdown.includes("one();"));
  });

  it("says no, and keeps nothing, when the site cannot be reached or the account changed", async () => {
    const t = setup({ fail: () => new ApiError(0, "Could not reach") });
    const first = await t.build();
    assert.equal(await first.notes.save(args), false);
    await assert.rejects(stat(join(first.storage, "notes")));
    let calls = 0;
    const switched = setup({ account: () => (++calls <= 1 ? "alice" : "bob") });
    const second = await switched.build();
    assert.equal(await second.notes.save(args), false);
    await assert.rejects(stat(join(second.storage, "notes")));
  });
});

describe("a saved copy of notes", () => {
  it("is written through temp files that leave nothing behind", async () => {
    const t = setup();
    const { notes, storage } = await t.build();
    await notes.save(args);
    const files = await readdir(join(storage, "notes"));
    assert.equal(files.length, 2);
    assert.ok(
      files.every((f) => /\.(json|md)$/.test(f)),
      files.join(),
    );
  });
});
