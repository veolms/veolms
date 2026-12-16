import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { ApiError } from "../api.ts";
import { findMarkedFolders } from "../known-folders.ts";
import type { Lesson } from "../lab-layout.ts";
import {
  collectCodeBlocks,
  createExamples,
  exampleContent,
  exampleFileName,
  exampleSources,
} from "../quiz-examples.ts";

const code = (c: string, extra: object = {}) => ({
  type: "code",
  language: "javascript",
  caption: [],
  wrap: false,
  code: c,
  ...extra,
});

describe("collectCodeBlocks", () => {
  it("finds blocks in toggles, list items and columns, in order; ignores inline code and empty code", () => {
    const doc = {
      blocks: [
        code("one"),
        {
          type: "heading",
          toggle: true,
          content: [{ type: "text", text: "h", marks: [{ type: "code" }] }],
          children: [code("two"), code("")],
        },
        {
          type: "list",
          items: [{ type: "listItem", children: [code("three")] }],
        },
        {
          type: "columns",
          columns: [{ children: [code("four")] }, { children: [code("five")] }],
        },
      ],
    };
    assert.deepEqual(
      collectCodeBlocks(doc).map((b) => b.code),
      ["one", "two", "three", "four", "five"],
    );
  });

  it("turns the inline caption into text and keeps the file name", () => {
    const [block] = collectCodeBlocks([
      code("x", {
        fileName: "math.js",
        caption: [
          { type: "text", text: "Reads the\n" },
          { type: "text", text: "file", marks: [{ type: "bold" }] },
        ],
      }),
    ]);
    assert.deepEqual(block, {
      language: "javascript",
      code: "x",
      fileName: "math.js",
      caption: "Reads the file",
    });
  });

  it("stops at depth 50", () => {
    let deep: unknown = code("deep");
    for (let i = 0; i < 60; i++) deep = { children: [deep] };
    assert.deepEqual(collectCodeBlocks(deep), []);
  });
});

describe("exampleFileName", () => {
  it("uses a safe own name as it is, else NN-stem.ext", () => {
    const js = "javascript";
    assert.equal(
      exampleFileName(1, { language: js, code: "" }),
      "01-example.js",
    );
    assert.equal(
      exampleFileName(2, {
        language: "typescript",
        code: "",
        fileName: "math.ts",
      }),
      "math.ts",
    );
    assert.equal(
      exampleFileName(3, { language: js, code: "", fileName: "Example 1" }),
      "03-example-1.js",
    );
    assert.equal(
      exampleFileName(4, { language: js, code: "", fileName: "../x.js" }),
      "04-x.js",
    );
    assert.equal(
      exampleFileName(5, { language: js, code: "", fileName: "config.json" }),
      "config.json",
    );
    assert.equal(
      exampleFileName(6, { language: "bash", code: "" }),
      "06-example.sh",
    );
    assert.equal(
      exampleFileName(7, { language: "python", code: "" }),
      "07-example.txt",
    );
  });

  it("refuses names that are not one safe segment with an allowed extension", () => {
    for (const fileName of ["a/b.js", ".env.js", "a.py", "con.js", "-x.js"]) {
      const name = exampleFileName(1, {
        language: "javascript",
        code: "",
        fileName,
      });
      assert.match(name, /^01-[a-z0-9-]+\.(js|txt)$/, fileName);
    }
  });

  it("a name longer than 80 characters falls back to NN-stem.ext, the stem capped at 40", () => {
    const fileName = `${"a".repeat(78)}.js`;
    assert.equal(
      exampleFileName(1, { language: "javascript", code: "", fileName }),
      `01-${"a".repeat(40)}.js`,
    );
  });

  it("a second block with the same name falls back, and the fallback is unique too", () => {
    const taken = new Set<string>();
    const block = { language: "javascript", code: "", fileName: "math.js" };
    assert.equal(exampleFileName(1, block, taken), "math.js");
    assert.equal(exampleFileName(2, block, taken), "02-math.js");
    assert.equal(
      exampleFileName(3, { ...block, fileName: "MATH.JS" }, taken),
      "03-math.js",
    );
    assert.equal(
      exampleFileName(4, { ...block, fileName: "04-math.js" }, taken),
      "04-math.js",
    );
    assert.equal(exampleFileName(4, block, taken), "04-math-2.js");
  });
});

describe("exampleContent", () => {
  it("puts the caption as a first comment for scripts only", () => {
    assert.equal(
      exampleContent({
        language: "javascript",
        code: "a();",
        caption: "Reads the file",
      }),
      "// Reads the file\na();",
    );
    assert.equal(
      exampleContent({ language: "json", code: "{}", caption: "Config" }),
      "{}",
    );
  });
});

const lesson = (id: string, o: { notes?: boolean; quiz?: boolean } = {}) =>
  ({
    id,
    title: `Lesson ${id}`,
    slug: id,
    locked: false,
    lockReason: null,
    done: false,
    hasNotes: !!o.notes,
    quizAssignmentId: o.quiz ? crypto.randomUUID() : null,
  }) as Lesson;

describe("exampleSources", () => {
  it("takes the earlier lessons with notes back to the nearest earlier quiz", () => {
    const [A, B, C] = [
      lesson("A", { notes: true }),
      lesson("B", { notes: true }),
      lesson("C", { quiz: true }),
    ];
    assert.deepEqual(exampleSources([A!, B!, C!], "C"), ["A", "B"]);
    const A2 = lesson("A", { notes: true, quiz: true });
    assert.deepEqual(exampleSources([A2, B!, C!], "C"), ["B"]);
    assert.deepEqual(exampleSources([A!, lesson("B"), C!], "C"), ["A"]);
    assert.deepEqual(exampleSources([lesson("Q", { quiz: true })], "Q"), []);
    assert.deepEqual(
      exampleSources([A!, lesson("Q", { quiz: true, notes: true })], "Q"),
      ["Q"],
    );
    assert.deepEqual(exampleSources([A!], "nope"), []);
  });

  it("a lesson 2 with notes and a lesson 3 quiz without notes gives lesson 2", () => {
    assert.deepEqual(
      exampleSources(
        [
          lesson("1"),
          lesson("2", { notes: true }),
          lesson("3", { quiz: true }),
        ],
        "3",
      ),
      ["2"],
    );
  });
});

describe("ensureExamples", () => {
  let top: string;
  let root: string;
  const made: string[] = [];
  after(async () => {
    for (const d of made) await rm(d, { recursive: true, force: true });
  });
  beforeEach(async () => {
    top = await mkdtemp(join(tmpdir(), "veolms-examples-"));
    made.push(top);
    root = await realpath(top);
    notes["2"] = { blocks: [code("two();", { fileName: "two.js" })] };
  });

  const course = {
    id: crypto.randomUUID(),
    title: "Node JS",
    slug: "node-js",
  } as never;
  const lessons = [
    lesson("1", { notes: true }),
    lesson("2", { notes: true }),
    lesson("3", { quiz: true }),
  ];
  const notes: Record<string, unknown> = {
    "1": { blocks: [code("one();")] },
    "2": { blocks: [code("two();", { fileName: "two.js" })] },
  };
  function api(missing: string[] = []) {
    const calls: string[] = [];
    return {
      calls,
      get: async (_site: string, path: string) => {
        calls.push(path);
        const id = path.split("/")[4]!;
        if (missing.includes(id)) throw new ApiError(404, "gone");
        return { doc: notes[id], publishedAt: "2026-12-01T00:00:00.000Z" };
      },
    };
  }
  const run = (a: ReturnType<typeof api>) =>
    createExamples({ api: a as never })(
      "https://s.test",
      root,
      course,
      lessons,
      lessons[2]!,
    );

  it("writes the examples and the marker; a second run changes nothing", async () => {
    const out = (await run(api()))!;
    assert.equal(out.folder, join(root, "node-js", "03-lesson-3", "examples"));
    assert.equal(out.written, 2);
    assert.deepEqual((await readdir(out.folder)).sort(), [
      ".procodrr",
      "01-example.js",
      "two.js",
    ]);
    const marker = await readFile(
      join(out.folder, ".procodrr", "examples.json"),
      "utf8",
    );
    assert.deepEqual(Object.keys(JSON.parse(marker).files).sort(), [
      "01-example.js",
      "two.js",
    ]);
    const again = (await run(api()))!;
    assert.equal(again.written, 0);
    assert.equal(
      await readFile(join(out.folder, ".procodrr", "examples.json"), "utf8"),
      marker,
    );
    assert.deepEqual(await findMarkedFolders(root, "examples.json"), [
      out.folder,
    ]);
  });

  it("leaves an edited file, refreshes an untouched one when the notes change, rewrites a deleted one", async () => {
    const out = (await run(api()))!;
    await writeFile(join(out.folder, "01-example.js"), "mine");
    notes["2"] = { blocks: [code("two v2();", { fileName: "two.js" })] };
    await run(api());
    assert.equal(
      await readFile(join(out.folder, "01-example.js"), "utf8"),
      "mine",
    );
    assert.equal(
      await readFile(join(out.folder, "two.js"), "utf8"),
      "two v2();",
    );
    await unlink(join(out.folder, "two.js"));
    assert.equal((await run(api()))!.written, 1);
    assert.equal(
      await readFile(join(out.folder, "two.js"), "utf8"),
      "two v2();",
    );
  });

  it("skips a lesson whose notes answer 404, writes the others", async () => {
    const out = (await run(api(["1"])))!;
    assert.deepEqual((await readdir(out.folder)).sort(), [
      ".procodrr",
      "two.js",
    ]);
    assert.equal(await readFile(join(out.folder, "two.js"), "utf8"), "two();");
  });

  it("another api error is not hidden", async () => {
    await assert.rejects(
      createExamples({
        api: {
          get: async () => {
            throw new ApiError(500, "boom");
          },
        } as never,
      })("https://s.test", root, course, lessons, lessons[2]!),
      ApiError,
    );
  });

  it("no code anywhere: undefined and no folder", async () => {
    const empty = { calls: [], get: async () => ({ doc: { blocks: [] } }) };
    assert.equal(await run(empty as never), undefined);
    await assert.rejects(stat(join(root, "node-js")));
  });

  it("no folder open: undefined and the api is never called", async () => {
    const a = api();
    const out = await createExamples({ api: a as never })(
      "https://s.test",
      undefined,
      course,
      lessons,
      lessons[2]!,
    );
    assert.equal(out, undefined);
    assert.deepEqual(a.calls, []);
  });

  it("a marker with hostile keys is never used as a path", async () => {
    const out = (await run(api()))!;
    await writeFile(
      join(out.folder, ".procodrr", "examples.json"),
      '{"files":{"../../evil.js":"x","__proto__":"x"}}',
    );
    await writeFile(join(out.folder, "two.js"), "mine");
    const outside = join(out.folder, "..", "..");
    const before = (await readdir(outside)).sort();
    await run(api());
    assert.equal(await readFile(join(out.folder, "two.js"), "utf8"), "mine");
    assert.deepEqual((await readdir(outside)).sort(), before);
    await assert.rejects(stat(join(out.folder, "..", "..", "evil.js")));
    const marker = await readFile(
      join(out.folder, ".procodrr", "examples.json"),
      "utf8",
    );
    assert.deepEqual(Object.keys(JSON.parse(marker).files).sort(), [
      "01-example.js",
    ]);
  });

  it("two quizzes asking for the same lesson cost one notes request", async () => {
    const a = api();
    const cache = new Map<string, never>();
    const ensure = createExamples({ api: a as never });
    await ensure("https://s.test", root, course, lessons, lessons[2]!, cache);
    await ensure("https://s.test", root, course, lessons, lessons[2]!, cache);
    assert.equal(a.calls.length, 2);
  });
});
