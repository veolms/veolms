import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { LessonNoteDoc, NoteBlock, NoteInline } from "@veolms/contracts";
import { noteToMarkdown, type NoteMarkdownLinks } from "./noteToMarkdown.ts";

const allBlocks = JSON.parse(
  readFileSync(new URL("../fixtures/all-blocks.json", import.meta.url), "utf8"),
) as LessonNoteDoc;

const noLinks: NoteMarkdownLinks = { tryIt: () => null, quiz: () => null };
const md = (blocks: NoteBlock[], links = noLinks) =>
  noteToMarkdown({ schemaVersion: 1, blocks }, links);

function text(value: string, marks?: NoteInline["marks"]): NoteInline {
  return { type: "text", text: value, ...(marks ? { marks } : {}) };
}
function para(value: string, marks?: NoteInline["marks"]): NoteBlock {
  return { type: "paragraph", content: [text(value, marks)] };
}
function item(value: string, children?: NoteBlock[], checked?: boolean) {
  return {
    type: "listItem" as const,
    content: [text(value)],
    ...(checked === undefined ? {} : { checked }),
    ...(children ? { children } : {}),
  };
}
function code(
  value: string,
  extra: Partial<Extract<NoteBlock, { type: "code" }>> = {},
): NoteBlock {
  return {
    type: "code",
    language: "js",
    caption: [],
    wrap: false,
    code: value,
    ...extra,
  };
}

test("headings and inline marks", () => {
  const out = md([
    {
      type: "heading",
      level: 2,
      id: "h",
      toggle: false,
      content: [text("Hi")],
    },
    {
      type: "paragraph",
      content: [
        text("a "),
        text("b", [{ type: "bold" }]),
        text(" "),
        text("c", [{ type: "italic" }]),
        text(" "),
        text("d", [{ type: "code" }]),
        text(" "),
        text("e", [{ type: "link", href: "https://x.test/a" }]),
        text(" "),
        text("f", [{ type: "strike" }]),
      ],
    },
  ]);
  assert.equal(out, "## Hi\n\na **b** *c* `d` [e](<https://x.test/a>) ~~f~~\n");
});

test("bold keeps spaces outside its markers so it still renders", () => {
  assert.equal(md([para(" b ", [{ type: "bold" }])]).trim(), "**b**");
});

test("code spans survive backticks inside", () => {
  assert.equal(md([para("a`b", [{ type: "code" }])]).trim(), "``a`b``");
});

test("lists nest, numbers and to-dos", () => {
  const out = md([
    {
      type: "bulletList",
      items: [
        item("One", [{ type: "orderedList", items: [item("A"), item("B")] }]),
      ],
    },
    {
      type: "todoList",
      items: [item("Done", undefined, true), item("Next", undefined, false)],
    },
  ]);
  assert.equal(out, "- One\n\n  1. A\n  2. B\n\n- [x] Done\n- [ ] Next\n");
});

test("a code block in a numbered list is indented under its number", () => {
  const out = md([
    { type: "orderedList", items: [item("Run", [code("x()")])] },
  ]);
  assert.match(out, /^1\. Run\n\n {3}```js\n {3}x\(\)\n {3}```/);
});

test("quote and callout", () => {
  const out = md([
    { type: "quote", content: [text("Wise")] },
    {
      type: "callout",
      icon: "💡",
      color: "default",
      gap: 8,
      content: [text("Tip")],
      children: [para("More")],
    },
  ]);
  assert.equal(out, "> Wise\n\n> 💡 Tip\n>\n> More\n");
});

test("toggle is its summary in bold, then its content", () => {
  const out = md([
    {
      type: "toggle",
      summary: [text("Why?")],
      open: false,
      children: [para("Because")],
    },
  ]);
  assert.equal(out, "**Why?**\n\nBecause\n");
});

test("code keeps language, file name, caption and a Try it link", () => {
  const seen: number[] = [];
  const out = md(
    [code("a()", { fileName: "math.js", caption: [text("Adds")] })],
    {
      tryIt: (i) => (seen.push(i), `vscode://x/try?i=${i}`),
      quiz: () => null,
    },
  );
  assert.equal(
    out,
    "`math.js`\n\n```js\na()\n```\n\nAdds\n\n[Try it](<vscode://x/try?i=0>)\n",
  );
  assert.deepEqual(seen, [0]);
});

test("a fence longer than any backticks in the code", () => {
  assert.match(md([code("a ``` b")]), /^````js\na ``` b\n````/);
});

test("no Try it line when tryIt gives no link", () => {
  assert.doesNotMatch(md([code("a()")]), /Try it/);
});

test("Review Focus: codeIndex follows collectCodeBlocks order (toggle, columns, lists, idea)", () => {
  const col = (children: NoteBlock[]) => ({
    type: "column" as const,
    children,
  });
  const blocks: NoteBlock[] = [
    code("c0"),
    {
      type: "toggle",
      summary: [text("t")],
      open: true,
      children: [
        code("c1"),
        {
          type: "toggle",
          summary: [text("u")],
          open: true,
          children: [code("c2")],
        },
      ],
    },
    code("   "), // empty code is not counted
    {
      type: "columns",
      widths: [0.5, 0.5],
      gap: 16,
      stackOrder: "normal",
      columns: [col([code("c3"), code("c4")]), col([code("c5")])],
    },
    { type: "bulletList", items: [item("i", [code("c6")])] },
    {
      type: "idea",
      id: "i",
      question: [text("q")],
      children: [code("c7")],
      deeper: [code("c8")],
    },
    code("c9"),
  ];
  const calls: [number, string][] = [];
  const out = md(blocks, {
    tryIt: (i) => (calls.push([i, "?"]), `L${i}`),
    quiz: () => null,
  });
  // The link text after each block names the index it was given.
  const order = [
    ...out.matchAll(/```js\n\s*(c\d)\n\s*```[\s\S]*?\[Try it\]\(<L(\d+)>\)/g),
  ].map((m) => `${m[1]}=${m[2]}`);
  assert.deepEqual(order, [
    "c0=0",
    "c1=1",
    "c2=2",
    "c3=3",
    "c4=4",
    "c5=5",
    "c6=6",
    "c7=7",
    "c8=8",
    "c9=9",
  ]);
  assert.equal(calls.length, 10);
});

test("pictures: svg inline, protected media as a line", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  const out = md([
    {
      type: "image",
      svg,
      alt: "A box",
      caption: [text("Cap")],
      width: 1,
      align: "center",
    },
    {
      type: "image",
      mediaId: "11111111-1111-4111-8111-111111111111",
      alt: "Hero",
      caption: [],
      width: 1,
      align: "center",
    },
  ]);
  assert.ok(
    out.includes(
      `![A box](data:image/svg+xml;base64,${b64(
        '<svg xmlns="http://www.w3.org/2000/svg" style="background:#fff"></svg>',
      )})\n\nCap`,
    ),
  );
  assert.ok(
    out.includes("*Picture: Hero. Open the notes on the website to see it.*"),
  );
});

const b64 = (svg: string) => Buffer.from(svg, "utf8").toString("base64");
/** The picture the reading view would draw, from the one image in the Markdown. */
function drawn(svg: string): string {
  const out = md([
    {
      type: "image",
      svg,
      alt: "",
      caption: [],
      width: 1,
      align: "center",
    },
  ]);
  const found = /data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/.exec(out);
  assert.ok(found, out);
  return Buffer.from(found[1]!, "base64").toString("utf8");
}

test("an svg picture sits on a light surface, so dark text stays readable on a dark editor", () => {
  const rest = '<rect width="4" height="4"/><text>an array</text></svg>';
  assert.equal(
    drawn(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">${rest}`),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" style="background:#fff">${rest}`,
  );
});

test("a picture's own style wins over the light surface, in either kind of quote", () => {
  assert.equal(
    drawn('<svg style="background:#111;color:red"></svg>'),
    '<svg style="background:#fff;background:#111;color:red"></svg>',
  );
  assert.equal(
    drawn("<svg style='background:#111'></svg>"),
    "<svg style='background:#fff;background:#111'></svg>",
  );
});

test("the light surface goes on the picture's own svg tag, whatever comes before or inside it", () => {
  assert.equal(
    drawn('<?xml version="1.0"?>\n<svg data-note="a>b" width="4"><svg/></svg>'),
    '<?xml version="1.0"?>\n<svg data-note="a>b" width="4" style="background:#fff"><svg/></svg>',
  );
  assert.equal(drawn("<svg/>"), '<svg style="background:#fff"/>');
});

test("table, columns, math, divider, toc", () => {
  const out = md([
    {
      type: "table",
      headerRow: true,
      headerColumn: false,
      rows: [
        { cells: [{ content: [text("A")] }, { content: [text("B|C")] }] },
        { cells: [{ content: [text("1")] }, { content: [text("2")] }] },
      ],
    },
    {
      type: "columns",
      widths: [0.5, 0.5],
      gap: 16,
      stackOrder: "normal",
      columns: [
        { type: "column", children: [para("left")] },
        { type: "column", children: [para("right")] },
      ],
    },
    { type: "math", latex: "x^2" },
    { type: "divider" },
    { type: "toc" },
  ]);
  assert.equal(
    out,
    "| A | B\\|C |\n| --- | --- |\n| 1 | 2 |\n\nleft\n\nright\n\n$$\nx^2\n$$\n\n---\n",
  );
});

test("idea, timeline, bookmark, embed", () => {
  const out = md([
    {
      type: "idea",
      id: "i",
      question: [text("Why?")],
      children: [para("Because")],
      deeper: [para("More")],
    },
    {
      type: "timeline",
      events: [
        { when: "1999", icon: "start", content: [text("Began")] },
        { when: "2000", icon: "release", content: [text("Shipped")] },
      ],
    },
    {
      type: "bookmark",
      url: "https://x.test",
      title: "X site",
      description: "About X",
    },
    { type: "embed", provider: "youtube", url: "https://youtu.be/abc" },
  ]);
  assert.equal(
    out,
    "## Why?\n\nBecause\n\n**Go deeper**\n\nMore\n\n- **1999**: Began\n- **2000**: Shipped\n\n[X site](<https://x.test>)\n\nAbout X\n\n[Open the youtube video](<https://youtu.be/abc>)\n",
  );
});

test("a link that is not http, https or mailto is not a link", () => {
  const out = md([
    {
      type: "bookmark",
      url: "javascript:alert(1)",
      title: "t",
      description: "",
    },
    para("x", [{ type: "link", href: "javascript:alert(1)" }]),
  ]);
  assert.doesNotMatch(out, /\]\(/);
});

test("quiz becomes a link when one is given, else is dropped; lab is a line", () => {
  const blocks: NoteBlock[] = [
    { type: "quiz", quizId: "11111111-1111-4111-8111-111111111111" },
    { type: "lab", assignmentId: "11111111-1111-4111-8111-111111111111" },
  ];
  assert.equal(
    md(blocks, { tryIt: () => null, quiz: () => "vscode://x/open?k=quiz" }),
    "[Take the quiz](<vscode://x/open?k=quiz>)\n\nLab: open it from the lessons list.\n",
  );
  assert.equal(md(blocks), "Lab: open it from the lessons list.\n");
});

test("Review Focus 5: markup in text shows as the same characters", () => {
  const input = "*a* _b_ [c](d) <script>x</script> <!-- y -->";
  const out = md([para(input)]).trim();
  assert.equal(
    out,
    "\\*a\\* \\_b\\_ \\[c\\](d) \\<script\\>x\\</script\\> \\<!-- y --\\>",
  );
  assert.ok(!out.includes("<script>"));
  assert.ok(!/(^|[^\\])</.test(out), "every < is escaped");
});

test("text that looks like a list, heading or table cell stays text", () => {
  assert.equal(md([para("- no\n1. no")]).trim(), "\\- no  \n1\\. no");
  assert.equal(md([para("# no")]).trim(), "\\# no");
});

test("never emits raw HTML tags for the all-blocks fixture", () => {
  const out = noteToMarkdown(allBlocks, {
    tryIt: (i) => `vscode://x/try?i=${i}`,
    quiz: () => "vscode://x/open",
  });
  assert.ok(out.length > 0);
  assert.doesNotMatch(
    out.replace(/```[\s\S]*?```/g, ""),
    /<(?!https?:|vscode:|mailto:)[a-z!/]/i,
  );
});

test("math with $$, $ or < in it cannot end early or become HTML", () => {
  const block = md([
    { type: "math", latex: "x\n$$\n<img src=//e/x onerror=1>" },
  ]);
  assert.match(
    block,
    /^```latex\nx\n\$\$\n<img src=\/\/e\/x onerror=1>\n```\n$/,
  );
  const inline = md([
    {
      type: "paragraph",
      content: [
        text("<b>x</b>$", [{ type: "inlineMath", latex: "<b>x</b>$" }]),
      ],
    },
  ]);
  assert.equal(inline, "`<b>x</b>$`\n");
  assert.equal(md([{ type: "math", latex: "x^2" }]), "$$\nx^2\n$$\n");
});

test("paragraphs inside a list item stay separate blocks", () => {
  const out = md([
    {
      type: "bulletList",
      items: [item("One", [para("Two"), para("Three")]), item("Next")],
    },
  ]);
  assert.equal(out, "- One\n\n  Two\n\n  Three\n- Next\n");
});

test("children of a to-do item sit at its text column, so they are not code", () => {
  const out = md([
    {
      type: "todoList",
      items: [
        item("Next", [
          para("Child"),
          { type: "bulletList", items: [item("Sub")] },
        ]),
        item("Done", undefined, true),
      ],
    },
  ]);
  assert.equal(out, "- [ ] Next\n\n  Child\n\n  - Sub\n- [x] Done\n");
  assert.doesNotMatch(out, /^ {4,}\S/m);
});

test("a | in a table cell's code, math or link does not end the cell", () => {
  const row = md([
    {
      type: "table",
      headerRow: true,
      headerColumn: false,
      rows: [
        {
          cells: [
            { content: [text("a || b", [{ type: "code" }])] },
            { content: [text("x", [{ type: "inlineMath", latex: "|x|" }])] },
            {
              content: [
                text("link", [{ type: "link", href: "https://x.dev/?q=a|b" }]),
              ],
            },
          ],
        },
      ],
    },
  ]).split("\n")[0];
  assert.equal(
    row,
    "| `a \\|\\| b` | $\\|x\\|$ | [link](<https://x.dev/?q=a%7Cb>) |",
  );
});
