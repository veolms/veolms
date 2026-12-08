import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  importNotionImageRequestSchema,
  lessonNoteDocSchema,
  type LessonNoteDoc,
  type NoteBlock,
} from "@veolms/contracts";

const allBlocks = JSON.parse(
  readFileSync(new URL("../fixtures/all-blocks.json", import.meta.url), "utf8"),
) as LessonNoteDoc;

function docWith(...blocks: unknown[]) {
  return { schemaVersion: 1, blocks };
}

function para(text: string, marks?: unknown[]) {
  return {
    type: "paragraph",
    content: [{ type: "text", text, ...(marks ? { marks } : {}) }],
  };
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
const MEDIA_ID = "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6";

function image(fields: Record<string, unknown>) {
  return {
    type: "image",
    alt: "",
    caption: [],
    width: 1,
    align: "center",
    ...fields,
  };
}

test("schema accepts a document with every block type", () => {
  const result = lessonNoteDocSchema.safeParse(allBlocks);
  assert.equal(result.success, true, JSON.stringify(result.error?.issues));
  const seen = new Set<string>();
  const visit = (blocks: NoteBlock[]) => {
    for (const block of blocks) {
      seen.add(block.type);
      if ("children" in block && block.children) visit(block.children);
      if (block.type === "columns")
        block.columns.forEach((c) => visit(c.children));
      if (
        block.type === "bulletList" ||
        block.type === "orderedList" ||
        block.type === "todoList"
      ) {
        block.items.forEach((item) => visit(item.children ?? []));
      }
    }
  };
  visit(allBlocks.blocks);
  for (const type of [
    "paragraph",
    "heading",
    "bulletList",
    "orderedList",
    "todoList",
    "toggle",
    "quote",
    "callout",
    "divider",
    "code",
    "table",
    "columns",
    "image",
    "embed",
    "bookmark",
    "math",
    "toc",
  ]) {
    assert.ok(seen.has(type), `fixture is missing ${type}`);
  }
});

test("schema rejects javascript: links", () => {
  const doc = docWith(
    para("x", [{ type: "link", href: "javascript:alert(1)" }]),
  );
  assert.equal(lessonNoteDocSchema.safeParse(doc).success, false);
  const bookmark = docWith({
    type: "bookmark",
    url: "javascript:alert(1)",
    title: "",
    description: "",
  });
  assert.equal(lessonNoteDocSchema.safeParse(bookmark).success, false);
  const ok = docWith(
    para("x", [{ type: "link", href: "mailto:a@example.com" }]),
  );
  assert.equal(lessonNoteDocSchema.safeParse(ok).success, true);
});

test("schema rejects an unknown block type", () => {
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith({ type: "html", html: "<b>x</b>" }))
      .success,
    false,
  );
  // unknown keys and unknown marks too
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith({ ...para("x"), style: "color:red" }))
      .success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(para("x", [{ type: "blink" }])))
      .success,
    false,
  );
});

test("schema rejects an embed from a host off the list", () => {
  const bad = docWith({
    type: "embed",
    provider: "youtube",
    url: "https://evil.example/watch",
  });
  assert.equal(lessonNoteDocSchema.safeParse(bad).success, false);
  const spoof = docWith({
    type: "embed",
    provider: "youtube",
    url: "https://youtube.com.evil.example/x",
  });
  assert.equal(lessonNoteDocSchema.safeParse(spoof).success, false);
  const ok = docWith({
    type: "embed",
    provider: "vimeo",
    url: "https://vimeo.com/123",
  });
  assert.equal(lessonNoteDocSchema.safeParse(ok).success, true);
});

test("schema rejects an image with both mediaId and svg", () => {
  assert.equal(
    lessonNoteDocSchema.safeParse(
      docWith(image({ mediaId: MEDIA_ID, svg: SVG })),
    ).success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(image({}))).success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(image({ mediaId: "pending:img-1" })))
      .success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(image({ mediaId: MEDIA_ID })))
      .success,
    true,
  );
});

test("schema rejects svg that is not SVG", () => {
  for (const svg of [
    "<script>alert(1)</script>",
    "hello",
    '<?xml version="1.0"?><html/>',
  ]) {
    assert.equal(
      lessonNoteDocSchema.safeParse(docWith(image({ svg }))).success,
      false,
      svg,
    );
  }
  const huge = `<svg>${"a".repeat(150_001)}</svg>`;
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(image({ svg: huge }))).success,
    false,
  );
  const iconDoc = docWith({
    type: "callout",
    icon: { svg: "pending:icon-1" },
    color: "default",
    gap: 8,
    content: [],
    children: [],
  });
  assert.equal(lessonNoteDocSchema.safeParse(iconDoc).success, false);
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(image({ svg: SVG }))).success,
    true,
  );
});

function columns(widths: number[], gap = 8) {
  return {
    type: "columns",
    widths,
    gap,
    stackOrder: "normal",
    columns: widths.map(() => ({ type: "column", children: [para("x")] })),
  };
}

test("columns widths must sum to 1", () => {
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(columns([0.5, 0.4]))).success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(columns([0.3333, 0.3333, 0.3334])))
      .success,
    true,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(columns([1]))).success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(
      docWith(columns([0.2, 0.2, 0.2, 0.2, 0.1, 0.1])),
    ).success,
    false,
  );
  const mismatch = { ...columns([0.5, 0.5]), widths: [0.25, 0.25, 0.5] };
  assert.equal(lessonNoteDocSchema.safeParse(docWith(mismatch)).success, false);
});

test("gap must be on the scale", () => {
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(columns([0.5, 0.5], 10))).success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(columns([0.5, 0.5], 48))).success,
    true,
  );
});

test("schema rejects duplicate heading ids", () => {
  const heading = {
    type: "heading",
    level: 2,
    id: "same",
    toggle: false,
    content: [],
  };
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(heading, heading)).success,
    false,
  );
});

test("import-image request takes attachment sources and allowed https hosts only", () => {
  const base = { blockId: MEDIA_ID, spaceId: MEDIA_ID };
  const ok = (source: string) =>
    importNotionImageRequestSchema.safeParse({ ...base, source }).success;
  assert.equal(
    ok("attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:icon.svg"),
    true,
  );
  assert.equal(ok("https://www.notion.so/icons/compass_blue.svg"), true);
  assert.equal(ok("https://evil.example/x.png"), false);
  assert.equal(ok("http://www.notion.so/icons/x.svg"), false);
  assert.equal(ok("attachment:not-a-uuid:x.png"), false);
});

test("links, bookmarks and embeds refuse spaces at either end and control characters", () => {
  const link = (href: string) =>
    lessonNoteDocSchema.safeParse(docWith(para("x", [{ type: "link", href }])))
      .success;
  assert.equal(link("https://example.com/a"), true);
  assert.equal(link(" https://example.com/a"), false);
  assert.equal(link("https://example.com/a "), false);
  assert.equal(link("https://exa\tmple.com/a"), false);
  assert.equal(link("https://example.com/\na"), false);
  assert.equal(link("java\u0000script:alert(1)"), false);

  const bookmark = (url: string) =>
    lessonNoteDocSchema.safeParse(
      docWith({ type: "bookmark", url, title: "", description: "" }),
    ).success;
  assert.equal(bookmark("https://example.com"), true);
  assert.equal(bookmark("\u0001https://example.com"), false);

  const embed = (url: string) =>
    lessonNoteDocSchema.safeParse(
      docWith({ type: "embed", provider: "youtube", url }),
    ).success;
  assert.equal(embed("https://www.youtube.com/embed/abc"), true);
  assert.equal(embed(" https://www.youtube.com/embed/abc"), false);
  assert.equal(embed("https://www.youtube.com:8443/embed/abc"), false);
  assert.equal(embed("https://www.youtube.com:443/embed/abc"), false);
});

test("import-image request takes exactly the three source forms, spaceId optional", () => {
  const ok = (source: string, spaceId?: string) =>
    importNotionImageRequestSchema.safeParse({
      blockId: MEDIA_ID,
      ...(spaceId ? { spaceId } : {}),
      source,
    }).success;
  // 1. a file uploaded to Notion
  assert.equal(
    ok("attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:a b.png"),
    true,
  );
  // 2. a built-in icon
  assert.equal(
    ok("https://www.notion.so/icons/compass_blue.svg", MEDIA_ID),
    true,
  );
  // 3. https on an allowed host
  assert.equal(
    ok("https://prod-files-secure.s3.us-west-2.amazonaws.com/x/y.png"),
    true,
  );
  assert.equal(ok("https://img.notionusercontent.com/s3/x.png"), true);

  assert.equal(ok("https://evil.example/x.png"), false);
  assert.equal(ok("https://www.notion.so:8443/icons/x.svg"), false);
  assert.equal(ok("https://user@www.notion.so/image/x"), false);
  assert.equal(ok(" https://www.notion.so/icons/x.svg"), false);
  assert.equal(
    ok("attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:a\nb.png"),
    false,
  );
  assert.equal(
    ok("attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:../x.png"),
    false,
  );
  assert.equal(ok("data:image/png;base64,AAAA"), false);
  assert.equal(
    importNotionImageRequestSchema.safeParse({
      blockId: MEDIA_ID,
      spaceId: "not-a-uuid",
      source: "https://www.notion.so/icons/x.svg",
    }).success,
    false,
  );
});

const UUID_A = "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6";
const UUID_B = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const quizBlock = (quizId = UUID_A) => ({ type: "quiz", quizId });
const labBlock = (assignmentId = UUID_B) => ({ type: "lab", assignmentId });

test("a quiz and a lab block pass at the top level and inside a toggle and a toggle heading", () => {
  const quiz = quizBlock(),
    lab = labBlock();
  assert.ok(lessonNoteDocSchema.safeParse(docWith(quiz, lab)).success);
  assert.ok(
    lessonNoteDocSchema.safeParse(
      docWith({ type: "toggle", summary: [], open: false, children: [lab] }),
    ).success,
  );
  assert.ok(
    lessonNoteDocSchema.safeParse(
      docWith({
        type: "heading",
        level: 2,
        id: "practice",
        toggle: true,
        content: [{ type: "text", text: "Practice" }],
        children: [lab],
      }),
    ).success,
  );
});

test("quiz and lab blocks are refused inside columns, lists, quotes and callouts", () => {
  const parents = (child: unknown): Record<string, unknown> => ({
    columns: {
      type: "columns",
      widths: [0.5, 0.5],
      gap: 8,
      stackOrder: "normal",
      columns: [
        { type: "column", children: [child] },
        { type: "column", children: [] },
      ],
    },
    bulletList: {
      type: "bulletList",
      items: [{ type: "listItem", content: [], children: [child] }],
    },
    quote: { type: "quote", content: [], children: [child] },
    callout: {
      type: "callout",
      icon: null,
      color: "gray_background",
      gap: 8,
      content: [],
      children: [child],
    },
  });
  for (const child of [quizBlock(), labBlock()]) {
    for (const [name, parent] of Object.entries(parents(child))) {
      assert.equal(
        lessonNoteDocSchema.safeParse(docWith(parent)).success,
        false,
        `${child.type} inside ${name}`,
      );
    }
  }
});

test("a quiz block with any other key is refused", () => {
  assert.equal(
    lessonNoteDocSchema.safeParse(
      docWith({ type: "quiz", quizId: UUID_A, title: "x" }),
    ).success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith({ type: "quiz", quizId: "nope" }))
      .success,
    false,
  );
});

test("a fourth quiz block or a fourth lab block is refused", () => {
  for (const make of [quizBlock, labBlock]) {
    const blocks = (n: number) => Array.from({ length: n }, () => make());
    assert.ok(lessonNoteDocSchema.safeParse(docWith(...blocks(3))).success);
    assert.equal(
      lessonNoteDocSchema.safeParse(docWith(...blocks(4))).success,
      false,
    );
  }
  // The two kinds count apart.
  assert.ok(
    lessonNoteDocSchema.safeParse(
      docWith(
        quizBlock(),
        quizBlock(),
        quizBlock(),
        labBlock(),
        labBlock(),
        labBlock(),
      ),
    ).success,
  );
});

const idea = (fields: Record<string, unknown> = {}) => ({
  type: "idea",
  id: "what-is-a-server",
  question: [{ type: "text", text: "What is a server?" }],
  children: [para("A computer that answers.")],
  ...fields,
});
const issuesOf = (doc: unknown) => {
  const result = lessonNoteDocSchema.safeParse(doc);
  return result.success ? [] : result.error.issues;
};

test("an idea with a question, blocks and a Go deeper fold passes at the top level", () => {
  const result = lessonNoteDocSchema.safeParse(
    docWith(idea({ deeper: [para("More.")] })),
  );
  assert.equal(result.success, true, JSON.stringify(result.error?.issues));
});

test("an idea without deeper passes; an idea with empty children or an empty deeper is refused", () => {
  assert.ok(lessonNoteDocSchema.safeParse(docWith(idea())).success);
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(idea({ children: [] }))).success,
    false,
  );
  assert.equal(
    lessonNoteDocSchema.safeParse(docWith(idea({ deeper: [] }))).success,
    false,
  );
});

test("an idea inside a toggle, a column, a toggle heading or another idea is refused at its path", () => {
  const message = "An idea can only sit at the top of the note";
  const inner = idea({ id: "inner" });
  const toggle = issuesOf(
    docWith({ type: "toggle", summary: [], open: false, children: [inner] }),
  );
  assert.deepEqual(
    toggle.map((issue) => [issue.path, issue.message]),
    [[["blocks", 0, "children", 0], message]],
  );
  const column = issuesOf(
    docWith({
      type: "columns",
      widths: [0.5, 0.5],
      gap: 8,
      stackOrder: "normal",
      columns: [
        { type: "column", children: [inner] },
        { type: "column", children: [] },
      ],
    }),
  );
  assert.deepEqual(
    column.map((issue) => issue.path),
    [["blocks", 0, "columns", 0, "children", 0]],
  );
  const heading = issuesOf(
    docWith({
      type: "heading",
      level: 2,
      id: "h",
      toggle: true,
      content: [],
      children: [inner],
    }),
  );
  assert.deepEqual(
    heading.map((issue) => issue.path),
    [["blocks", 0, "children", 0]],
  );
  const nested = issuesOf(docWith(idea({ children: [inner] })));
  assert.deepEqual(
    nested.map((issue) => [issue.path, issue.message]),
    [[["blocks", 0, "children", 0], message]],
  );
  const inFold = issuesOf(docWith(idea({ deeper: [inner] })));
  assert.deepEqual(
    inFold.map((issue) => issue.path),
    [["blocks", 0, "deeper", 0]],
  );
});

test("an idea shares the heading id space", () => {
  const issues = issuesOf(
    docWith(idea({ id: "same" }), {
      type: "heading",
      level: 2,
      id: "same",
      toggle: false,
      content: [],
    }),
  );
  assert.equal(issues.length, 1);
});

const event = (fields: Record<string, unknown> = {}) => ({
  when: "2009",
  icon: "start",
  content: [{ type: "text", text: "Node.js is born" }],
  ...fields,
});
const timeline = (events: unknown[]) => ({ type: "timeline", events });

test("a timeline with 2 and with 12 events passes; with 1 or 13 events it is refused", () => {
  const events = (n: number) => Array.from({ length: n }, () => event());
  for (const [n, ok] of [
    [1, false],
    [2, true],
    [12, true],
    [13, false],
  ] as const) {
    assert.equal(
      lessonNoteDocSchema.safeParse(docWith(timeline(events(n)))).success,
      ok,
      `${n} events`,
    );
  }
});

test("a timeline event with an unknown icon, an empty or 25-character when, or a picture with both or neither source is refused", () => {
  const refused = (fields: Record<string, unknown>) =>
    lessonNoteDocSchema.safeParse(docWith(timeline([event(), event(fields)])))
      .success === false;
  assert.ok(refused({ icon: "rocket" }));
  assert.ok(refused({ when: "" }));
  assert.ok(refused({ when: "   " }));
  assert.ok(refused({ when: "x".repeat(25) }));
  assert.ok(refused({ picture: { mediaId: MEDIA_ID, svg: SVG, alt: "" } }));
  assert.ok(refused({ picture: { alt: "" } }));
  assert.ok(refused({ picture: { svg: SVG } }));
  const accepted = (fields: Record<string, unknown>) =>
    lessonNoteDocSchema.safeParse(docWith(timeline([event(), event(fields)])))
      .success;
  assert.ok(accepted({ when: "x".repeat(24) }));
  assert.ok(accepted({ when: `  ${"x".repeat(24)}  ` }));
  assert.ok(accepted({ picture: { svg: SVG, alt: "" } }));
  assert.ok(accepted({ picture: { mediaId: MEDIA_ID, alt: "A logo" } }));
});

test("a quiz and a lab block pass inside an idea's children and inside its deeper fold", () => {
  const result = lessonNoteDocSchema.safeParse(
    docWith(
      idea({
        children: [para("x"), quizBlock()],
        deeper: [labBlock()],
      }),
    ),
  );
  assert.equal(result.success, true, JSON.stringify(result.error?.issues));
});

test("a quiz under a non-toggle heading is refused at its path", () => {
  const issues = issuesOf(
    docWith({
      type: "heading",
      level: 2,
      id: "practice",
      toggle: false,
      content: [{ type: "text", text: "Practice" }],
      children: [quizBlock()],
    }),
  );
  assert.deepEqual(
    issues.map((issue) => issue.path),
    [["blocks", 0, "children", 0]],
  );
});

test("a timeline event's when is saved without the spaces around it", () => {
  const result = lessonNoteDocSchema.safeParse(
    docWith(timeline([event(), event({ when: "   2009   " })])),
  );
  assert.equal(result.success, true);
  const block = result.data?.blocks[0];
  assert.equal(
    block?.type === "timeline" ? block.events[1]?.when : null,
    "2009",
  );
});
