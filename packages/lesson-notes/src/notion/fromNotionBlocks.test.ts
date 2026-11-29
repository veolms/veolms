import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  importNotionImageRequestSchema,
  lessonNoteDocSchema,
  type NoteBlock,
} from "@veolms/contracts";
import {
  fakeId,
  notionPayload,
  SPACE_ID,
  title,
  type FakeBlock,
  type MissingEntry,
} from "../../fixtures/notion-payload.ts";
import {
  fromNotionBlocks,
  isNotionBlocksPayload,
  NotionPayloadError,
} from "./fromNotionBlocks.ts";
import { resolveNoteImages } from "./resolveNoteImages.ts";
import { LESSON_NOTE_MAX_DEPTH, noteDocDepth } from "../doc.ts";

function map(...roots: (FakeBlock | MissingEntry)[]) {
  return fromNotionBlocks(notionPayload(roots));
}

function only(...roots: FakeBlock[]): NoteBlock {
  const result = map(...roots);
  assert.equal(result.doc.blocks.length, 1, JSON.stringify(result.doc.blocks));
  assert.deepEqual(result.lost, []);
  return result.doc.blocks[0]!;
}

const text = (t: string) => ({ type: "text", text: t });

test("maps text with every mark", () => {
  const block = only({
    type: "text",
    properties: {
      title: title(
        "plain ",
        ["bold", [["b"]]],
        ["italic", [["i"]]],
        ["under", [["_"]]],
        ["strike", [["s"]]],
        ["code", [["c"]]],
        ["link", [["a", "https://example.com/a"]]],
        ["blue", [["h", "blue"]]],
        ["shade", [["h", "yellow_background"]]],
        ["⁍", [["e", "x^2"]]],
        ["both", [["b"], ["i"]]],
      ),
    },
    format: { block_color: "gray_background" },
  });
  assert.deepEqual(block, {
    type: "paragraph",
    color: "gray_background",
    content: [
      text("plain "),
      { ...text("bold"), marks: [{ type: "bold" }] },
      { ...text("italic"), marks: [{ type: "italic" }] },
      { ...text("under"), marks: [{ type: "underline" }] },
      { ...text("strike"), marks: [{ type: "strike" }] },
      { ...text("code"), marks: [{ type: "code" }] },
      {
        ...text("link"),
        marks: [{ type: "link", href: "https://example.com/a" }],
      },
      { ...text("blue"), marks: [{ type: "color", value: "blue" }] },
      {
        ...text("shade"),
        marks: [{ type: "color", value: "yellow_background" }],
      },
      { ...text("x^2"), marks: [{ type: "inlineMath", latex: "x^2" }] },
      { ...text("both"), marks: [{ type: "bold" }, { type: "italic" }] },
    ],
  });
});

test("maps the three headings and a toggle heading", () => {
  const result = map(
    { type: "header", properties: { title: title("Big") } },
    {
      type: "sub_header",
      properties: { title: title("Middle") },
      format: { toggleable: false },
    },
    { type: "sub_sub_header", properties: { title: title("Small\n") } },
    {
      type: "sub_header",
      properties: { title: title("Big") },
      format: { toggleable: true },
      children: [{ type: "text", properties: { title: title("hidden") } }],
    },
  );
  assert.deepEqual(result.doc.blocks, [
    {
      type: "heading",
      level: 1,
      id: "big",
      toggle: false,
      content: [text("Big")],
    },
    {
      type: "heading",
      level: 2,
      id: "middle",
      toggle: false,
      content: [text("Middle")],
    },
    {
      type: "heading",
      level: 3,
      id: "small",
      toggle: false,
      content: [text("Small")],
    },
    {
      type: "heading",
      level: 2,
      id: "big-2",
      toggle: true,
      open: false,
      content: [text("Big")],
      children: [{ type: "paragraph", content: [text("hidden")] }],
    },
  ]);
});

test("maps bulleted and numbered lists with nesting", () => {
  const result = map(
    {
      type: "bulleted_list",
      properties: { title: title("one") },
      children: [
        { type: "numbered_list", properties: { title: title("one.a") } },
      ],
    },
    { type: "bulleted_list", properties: { title: title("two") } },
    { type: "numbered_list", properties: { title: title("first") } },
    { type: "numbered_list", properties: { title: title("second") } },
  );
  assert.deepEqual(result.doc.blocks, [
    {
      type: "bulletList",
      items: [
        {
          type: "listItem",
          content: [text("one")],
          children: [
            {
              type: "orderedList",
              items: [{ type: "listItem", content: [text("one.a")] }],
            },
          ],
        },
        { type: "listItem", content: [text("two")] },
      ],
    },
    {
      type: "orderedList",
      items: [
        { type: "listItem", content: [text("first")] },
        { type: "listItem", content: [text("second")] },
      ],
    },
  ]);
});

test("maps to_do checked and unchecked", () => {
  const block = map(
    { type: "to_do", properties: { title: title("done"), checked: [["Yes"]] } },
    { type: "to_do", properties: { title: title("open"), checked: [["No"]] } },
    { type: "to_do", properties: { title: title("never touched") } },
  ).doc.blocks;
  assert.deepEqual(block, [
    {
      type: "todoList",
      items: [
        { type: "listItem", checked: true, content: [text("done")] },
        { type: "listItem", checked: false, content: [text("open")] },
        { type: "listItem", checked: false, content: [text("never touched")] },
      ],
    },
  ]);
});

test("maps toggle with 2 children", () => {
  assert.deepEqual(
    only({
      type: "toggle",
      properties: { title: title("Answer") },
      children: [
        { type: "text", properties: { title: title("first") } },
        { type: "text", properties: { title: title("second") } },
      ],
    }),
    {
      type: "toggle",
      open: false,
      summary: [text("Answer")],
      children: [
        { type: "paragraph", content: [text("first")] },
        { type: "paragraph", content: [text("second")] },
      ],
    },
  );
});

test("maps quote", () => {
  assert.deepEqual(
    only({
      type: "quote",
      properties: { title: title("Said once") },
      format: { block_color: "brown" },
    }),
    { type: "quote", color: "brown", content: [text("Said once")] },
  );
});

test("maps callout with an emoji icon and with an /icons/...svg icon and blue_background", () => {
  const emoji = only({
    type: "callout",
    properties: { title: title("Heads up") },
    format: { page_icon: "💡", block_color: "yellow_background" },
  });
  assert.deepEqual(emoji, {
    type: "callout",
    icon: "💡",
    color: "yellow_background",
    gap: 8,
    content: [text("Heads up")],
    children: [],
  });

  const calloutId = fakeId();
  const result = map({
    id: calloutId,
    type: "callout",
    format: {
      page_icon: "/icons/compass_blue.svg",
      block_color: "blue_background",
    },
    children: [{ type: "text", properties: { title: title("Inside") } }],
  });
  assert.equal(result.images.length, 1);
  const icon = result.images[0]!;
  assert.equal(icon.source, "https://www.notion.so/icons/compass_blue.svg");
  assert.equal(icon.blockId, calloutId);
  assert.equal(icon.spaceId, SPACE_ID);
  assert.deepEqual(result.doc.blocks[0], {
    type: "callout",
    icon: { svg: `pending:${icon.placeholderId}` },
    color: "blue_background",
    gap: 8,
    content: [],
    children: [{ type: "paragraph", content: [text("Inside")] }],
  });

  const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  const resolved = resolveNoteImages(
    result.doc,
    new Map([[icon.placeholderId, { svg }]]),
  );
  assert.deepEqual((resolved.blocks[0] as { icon: unknown }).icon, { svg });
  const dropped = resolveNoteImages(
    result.doc,
    new Map([[icon.placeholderId, null]]),
  );
  assert.equal((dropped.blocks[0] as { icon: unknown }).icon, null);
});

test("maps divider", () => {
  assert.deepEqual(only({ type: "divider" }), { type: "divider" });
});

test("maps code with language", () => {
  assert.deepEqual(
    only({
      type: "code",
      properties: {
        title: [["const a = 1;\nconsole.log(a);"]],
        language: [["JavaScript"]],
        caption: title("Example"),
      },
      format: { code_wrap: true },
    }),
    {
      type: "code",
      language: "javascript",
      caption: [text("Example")],
      wrap: true,
      code: "const a = 1;\nconsole.log(a);",
    },
  );
});

test("maps table with a header row", () => {
  assert.deepEqual(
    only({
      type: "table",
      format: {
        table_block_column_order: ["c2", "c1"],
        table_block_column_header: true,
      },
      children: [
        { type: "table_row", properties: { c1: title("B"), c2: title("A") } },
        { type: "table_row", properties: { c2: title("1") } },
      ],
    }),
    {
      type: "table",
      headerRow: true,
      headerColumn: false,
      rows: [
        { cells: [{ content: [text("A")] }, { content: [text("B")] }] },
        { cells: [{ content: [text("1")] }, { content: [] }] },
      ],
    },
  );
});

test("maps a column list with ratios 0.125 and 0.875", () => {
  assert.deepEqual(
    only({
      type: "column_list",
      children: [
        {
          type: "column",
          format: { column_ratio: 0.125 },
          children: [{ type: "divider" }],
        },
        {
          type: "column",
          format: { column_ratio: 0.875 },
          children: [{ type: "text", properties: { title: title("right") } }],
        },
      ],
    }),
    {
      type: "columns",
      widths: [0.125, 0.875],
      gap: 16,
      stackOrder: "normal",
      columns: [
        { type: "column", children: [{ type: "divider" }] },
        {
          type: "column",
          children: [{ type: "paragraph", content: [text("right")] }],
        },
      ],
    },
  );
  const equal = only({
    type: "column_list",
    children: [
      { type: "column", children: [{ type: "divider" }] },
      { type: "column", children: [{ type: "divider" }] },
      { type: "column", children: [{ type: "divider" }] },
    ],
  });
  assert.equal(equal.type, "columns");
  if (equal.type === "columns") {
    const sum = equal.widths.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) <= 0.001, String(sum));
  }
});

test("maps image with an attachment: source", () => {
  const imageId = fakeId();
  const source = "attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:tea-pot.svg";
  const result = map({
    id: imageId,
    type: "image",
    properties: {
      source: [[source]],
      title: [["tea-pot.svg"]],
      caption: title("Our pot"),
    },
    format: { display_source: source, block_alignment: "left" },
  });
  assert.equal(result.images.length, 1);
  const image = result.images[0]!;
  assert.deepEqual(image, {
    placeholderId: image.placeholderId,
    blockId: imageId,
    spaceId: SPACE_ID,
    source,
    alt: "Our pot",
  });
  assert.deepEqual(result.doc.blocks[0], {
    type: "image",
    mediaId: `pending:${image.placeholderId}`,
    alt: "Our pot",
    caption: [text("Our pot")],
    width: 1,
    align: "left",
  });
  assert.equal(
    lessonNoteDocSchema.safeParse(result.doc).success,
    false,
    "pending ids fail",
  );

  const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  const withSvg = resolveNoteImages(
    result.doc,
    new Map([[image.placeholderId, { svg }]]),
  );
  assert.equal(lessonNoteDocSchema.safeParse(withSvg).success, true);
  assert.equal((withSvg.blocks[0] as { svg?: string }).svg, svg);

  const mediaId = "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6";
  const withMedia = resolveNoteImages(
    result.doc,
    new Map([[image.placeholderId, { mediaId }]]),
  );
  assert.equal((withMedia.blocks[0] as { mediaId?: string }).mediaId, mediaId);
  assert.equal(lessonNoteDocSchema.safeParse(withMedia).success, true);

  const failed = resolveNoteImages(
    result.doc,
    new Map([[image.placeholderId, null]]),
  );
  assert.deepEqual(failed.blocks[0], {
    type: "paragraph",
    content: [text("Re-add this image: Our pot")],
  });
});

test("maps equation", () => {
  assert.deepEqual(
    only({ type: "equation", properties: { title: [["a^2 + b^2"]] } }),
    {
      type: "math",
      latex: "a^2 + b^2",
    },
  );
});

test("maps bookmark", () => {
  assert.deepEqual(
    only({
      type: "bookmark",
      properties: {
        link: [["https://example.com/read"]],
        title: [["Read this"]],
        description: [["A page worth reading."]],
      },
    }),
    {
      type: "bookmark",
      url: "https://example.com/read",
      title: "Read this",
      description: "A page worth reading.",
    },
  );
});

test("maps video embed", () => {
  assert.deepEqual(
    only({
      type: "video",
      properties: { source: [["https://youtu.be/abcdefghijk"]] },
      format: { display_source: "https://www.youtube.com/embed/abcdefghijk" },
    }),
    { type: "embed", provider: "youtube", url: "https://youtu.be/abcdefghijk" },
  );
  // An embed off the list keeps its address as a bookmark.
  assert.deepEqual(
    only({
      type: "embed",
      properties: { source: [["https://maps.example.com/x"]] },
    }),
    {
      type: "bookmark",
      url: "https://maps.example.com/x",
      title: "",
      description: "",
    },
  );
});

test("maps table of contents", () => {
  assert.deepEqual(only({ type: "table_of_contents" }), { type: "toc" });
});

test("mapper never keeps Notion file addresses", () => {
  const payload = JSON.parse(
    readFileSync(
      new URL("../../fixtures/notion-page.blocks.json", import.meta.url),
      "utf8",
    ),
  ) as unknown;
  const result = fromNotionBlocks(payload);
  const extra = map(
    {
      type: "image",
      properties: {
        source: [
          ["https://prod-files-secure.s3.us-west-2.amazonaws.com/x/y.png"],
        ],
      },
    },
    {
      type: "image",
      properties: { source: [["https://img.notionusercontent.com/s3/x.png"]] },
    },
    {
      type: "text",
      properties: {
        title: title(
          ["file", [["a", "https://file.notion.so/f/x.png"]]],
          ["page", [["a", "/0b6f3c2e1d4a4e5b8c7d9e0f1a2b3c4d"]]],
        ),
      },
    },
    {
      type: "bookmark",
      properties: { link: [["https://www.notion.so/some-page"]] },
    },
    {
      type: "callout",
      format: { page_icon: "https://www.notion.so/icons/x.svg" },
    },
  );
  for (const doc of [result.doc, extra.doc]) {
    const json = JSON.stringify(doc);
    for (const banned of [
      "notion.so",
      "amazonaws.com",
      "notionusercontent.com",
      "attachment:",
    ]) {
      assert.ok(!json.includes(banned), `doc holds ${banned}: ${json}`);
    }
  }
  assert.ok(result.images.length >= 2);
  assert.equal(extra.images.length, 3);
});

test("sub-pages, databases and unknown blocks are counted in lost", () => {
  const result = map(
    { type: "text", properties: { title: title("kept") } },
    { missing: true },
    { type: "page", properties: { title: title("Child page") } },
    { type: "collection_view", properties: {} },
    { type: "collection_view_page", properties: {} },
    { type: "transclusion_container", children: [{ type: "text" }] },
    { type: "breadcrumb" },
    { type: "breadcrumb" },
    { type: "text", properties: { title: title("deleted") }, alive: false },
  );
  assert.deepEqual(result.doc.blocks, [
    { type: "paragraph", content: [text("kept")] },
  ]);
  assert.deepEqual(
    [...result.lost].sort((a, b) => a.kind.localeCompare(b.kind)),
    [
      { kind: "database", count: 2 },
      { kind: "missing block", count: 1 },
      { kind: "sub-page", count: 1 },
      { kind: "synced block", count: 1 },
      { kind: "unknown block (breadcrumb)", count: 2 },
    ],
  );
  assert.equal(result.blockCount, 1);
});

test("a payload that is not Notion's shape throws NotionPayloadError", () => {
  for (const bad of [
    null,
    42,
    "text",
    {},
    { blocks: "x" },
    { blocks: [{}] },
    { blocks: [{ blockId: 1 }] },
  ]) {
    assert.throws(
      () => fromNotionBlocks(bad),
      NotionPayloadError,
      JSON.stringify(bad),
    );
  }
  assert.throws(
    () =>
      fromNotionBlocks({
        blocks: [{ blockId: "a", blockSubtree: { block: "x" } }],
      }),
    NotionPayloadError,
  );
});

test("isNotionBlocksPayload tells Notion's clipboard data from other text", () => {
  assert.equal(
    isNotionBlocksPayload(JSON.stringify(notionPayload([{ type: "divider" }]))),
    true,
  );
  assert.equal(isNotionBlocksPayload("<p>hello</p>"), false);
  assert.equal(isNotionBlocksPayload('{"blocks":3}'), false);
  assert.equal(isNotionBlocksPayload(""), false);
});

test("a mention keeps its visible text, or is counted as lost when it has none", () => {
  const result = map({
    type: "text",
    properties: {
      title: title(
        "See ",
        ["‣", [["p", "5a1e0000-0000-4000-8000-00000000abcd"]]],
        " and ",
        ["Event loop", [["p", "5a1e0000-0000-4000-8000-00000000abce"]]],
        ", by ",
        ["‣", [["u", "5a1e0000-0000-4000-8000-00000000abcf"]]],
      ),
    },
  });
  assert.deepEqual(result.doc.blocks, [
    {
      type: "paragraph",
      content: [text("See "), text(" and "), text("Event loop"), text(", by ")],
    },
  ]);
  assert.deepEqual(result.lost, [{ kind: "mention", count: 2 }]);
});

test("a table cut at the row or column cap is counted in lost", () => {
  const columns = Array.from({ length: 52 }, (_, i) => `c${i}`);
  const result = map({
    type: "table",
    format: { table_block_column_order: columns },
    children: Array.from({ length: 1_002 }, () => ({
      type: "table_row",
      properties: { c0: title("x") },
    })),
  });
  const table = result.doc.blocks[0]!;
  assert.equal(table.type, "table");
  if (table.type === "table") {
    assert.equal(table.rows.length, 1_000);
    assert.equal(table.rows[0]!.cells.length, 50);
  }
  assert.deepEqual(
    [...result.lost].sort((a, b) => a.kind.localeCompare(b.kind)),
    [
      { kind: "table columns past 50", count: 1 },
      { kind: "table rows past 1,000", count: 1 },
    ],
  );
  assert.equal(lessonNoteDocSchema.safeParse(result.doc).success, true);
});

test("a column list of more than 5 columns is laid out in order and counted in lost", () => {
  const result = map({
    type: "column_list",
    children: Array.from({ length: 6 }, (_, i) => ({
      type: "column",
      children: [{ type: "text", properties: { title: title(`col ${i}`) } }],
    })),
  });
  assert.equal(result.doc.blocks.length, 6);
  assert.ok(result.doc.blocks.every((block) => block.type === "paragraph"));
  assert.deepEqual(result.lost, [
    { kind: "columns past 5 (laid out in order)", count: 1 },
  ]);
});

test("column ratios are clamped to at least 0.05 and still sum to 1", () => {
  for (const ratios of [
    [1, 0.00001],
    [0.00001, 1, 0.00001],
    [1, 1, 1, 1, 0.0001],
    [1e-9, 1e-9, 1e-9, 1e-9, 1],
  ]) {
    const block = only({
      type: "column_list",
      children: ratios.map((ratio) => ({
        type: "column",
        format: { column_ratio: ratio },
        children: [{ type: "divider" }],
      })),
    });
    assert.equal(block.type, "columns");
    if (block.type !== "columns") continue;
    assert.ok(
      block.widths.every((width) => width >= 0.05 - 1e-9),
      JSON.stringify(block.widths),
    );
    const sum = block.widths.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) <= 0.001, String(sum));
    assert.equal(
      lessonNoteDocSchema.safeParse({ schemaVersion: 1, blocks: [block] })
        .success,
      true,
      JSON.stringify(block.widths),
    );
  }
});

test("every picture the importer lists passes the import-image request schema", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("../../fixtures/notion-page.blocks.json", import.meta.url),
      "utf8",
    ),
  ) as unknown;
  const fromFixture = fromNotionBlocks(fixture);
  assert.ok(fromFixture.images.length > 0, "the fixture has pictures");
  const built = map(
    {
      type: "image",
      properties: {
        source: [["attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:a.png"]],
      },
    },
    {
      type: "image",
      properties: {
        source: [
          ["https://prod-files-secure.s3.us-west-2.amazonaws.com/a/b.png"],
        ],
      },
    },
    { type: "callout", format: { page_icon: "/icons/compass_blue.svg" } },
  );
  for (const image of [...fromFixture.images, ...built.images]) {
    const parsed = importNotionImageRequestSchema.safeParse({
      blockId: image.blockId,
      ...(image.spaceId ? { spaceId: image.spaceId } : {}),
      source: image.source,
    });
    assert.equal(parsed.success, true, JSON.stringify(image));
  }
  assert.equal(built.images.length, 3);
});

test("a picture from another site is not listed for import and is counted in lost", () => {
  const result = map(
    {
      type: "image",
      properties: {
        source: [["https://i.example.com/photo.png"]],
        caption: title("A photo"),
      },
    },
    {
      type: "callout",
      format: { page_icon: "https://i.example.com/icon.svg" },
    },
  );
  assert.deepEqual(result.images, []);
  assert.deepEqual(result.doc.blocks[0], {
    type: "paragraph",
    content: [text("Re-add this image: A photo")],
  });
  assert.deepEqual(
    [...result.lost].sort((a, b) => a.kind.localeCompare(b.kind)),
    [
      { kind: "callout icon from another site", count: 1 },
      { kind: "image from another site", count: 1 },
    ],
  );
});

test("a paste nested deeper than a note allows is flattened, counted in lost, and saves", () => {
  // Toggles, lists, quotes and columns nested 45 levels deep.
  const kinds = ["toggle", "bulleted_list", "quote", "callout", "column_list"];
  let block: FakeBlock = {
    type: "text",
    properties: { title: title("bottom") },
  };
  for (let i = 0; i < 45; i += 1) {
    const kind = kinds[i % kinds.length]!;
    block =
      kind === "column_list"
        ? {
            type: "column_list",
            children: [
              { type: "column", children: [block] },
              { type: "column", children: [{ type: "divider" }] },
            ],
          }
        : {
            type: kind,
            properties: { title: title(`level ${i}`) },
            children: [block],
          };
  }
  const result = map(block);
  assert.ok(
    noteDocDepth(result.doc) <= LESSON_NOTE_MAX_DEPTH,
    String(noteDocDepth(result.doc)),
  );
  const parsed = lessonNoteDocSchema.safeParse(
    resolveNoteImages(result.doc, new Map()),
  );
  assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues?.[0]));
  assert.ok(
    result.lost.some((entry) => entry.kind === "too deep" && entry.count > 0),
    JSON.stringify(result.lost),
  );
  assert.ok(
    JSON.stringify(result.doc).includes("bottom"),
    "nothing is dropped",
  );

  // Exactly as deep as allowed: kept as it is, nothing lost.
  let fits: FakeBlock = { type: "divider" };
  for (let i = 1; i < LESSON_NOTE_MAX_DEPTH; i += 1) {
    fits = {
      type: "toggle",
      properties: { title: title("t") },
      children: [fits],
    };
  }
  const kept = map(fits);
  assert.equal(noteDocDepth(kept.doc), LESSON_NOTE_MAX_DEPTH);
  assert.deepEqual(kept.lost, []);
});
