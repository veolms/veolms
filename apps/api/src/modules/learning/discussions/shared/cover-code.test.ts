import assert from "node:assert/strict";
import { test } from "node:test";
import { fromMarkdown } from "mdast-util-from-markdown";
import { coverCode, coverTitleCode } from "./cover-code.ts";

const SECRET = "s3cr3tAnswer";

/** What a markdown reader would still draw as code after covering. */
function codeLeft(markdown: string) {
  const found: string[] = [];
  const walk = (node: {
    type: string;
    lang?: string | null;
    value?: string;
    children?: unknown[];
  }) => {
    if (node.type === "code") found.push(`${node.lang}:${node.value}`);
    for (const child of node.children ?? []) walk(child as typeof node);
  };
  walk(fromMarkdown(markdown));
  return found;
}

/** `parts` blocks of code, all gone, each leaving a cover to draw. */
function covers(name: string, content: string, parts = 1) {
  void test(name, () => {
    const out = coverCode(content);
    assert.ok(!out.content.includes(SECRET), out.content);
    assert.equal(out.coveredParts, parts, out.content);
    assert.deepEqual(
      codeLeft(out.content),
      Array.from({ length: parts }, () => "covered:"),
      JSON.stringify(out.content),
    );
  });
}

covers("a backtick fence", `Look:\n\n\`\`\`js\n${SECRET}()\n\`\`\`\n\nbye`);
covers("a tilde fence", `~~~\n${SECRET}\n~~~`);
covers(
  "a longer fence holding a shorter one",
  `\`\`\`\`\n\`\`\`\n${SECRET}\n\`\`\`\n\`\`\`\``,
);
covers(
  "an unclosed fence runs to the end",
  `intro\n\`\`\`\n\n${SECRET}\n\nmore`,
);
covers("a fence in a quote", `> \`\`\`js\n> ${SECRET}\n> \`\`\`\n> after`);
covers("an unclosed fence in a quote", `> \`\`\`\n> ${SECRET}`);
covers("a fence in a list", `- one\n\n  \`\`\`\n  ${SECRET}\n  \`\`\`\n- two`);
covers("a fence on the list marker", `1. \`\`\`\n   ${SECRET}\n   \`\`\``);
covers("a fence in a list in a quote", `> - \`\`\`\n>   ${SECRET}\n>   \`\`\``);
covers("an indented block", `text\n\n    const a = "${SECRET}";\n    a();`);
covers("an indented block in a quote", `> text\n>\n>     ${SECRET}`);
covers("an indented block in a list", `- item\n\n      ${SECRET}`);
covers("a tab-indented block", `text\n\n\t${SECRET}`);
covers("a pre block with blank lines", `<pre>\nx\n\n${SECRET}\n</pre>\n\nbye`);
covers("a code block in HTML", `<code>\n${SECRET}\n\n${SECRET}\n</code>`);
covers("a pre inside a div", `<div><pre>\n${SECRET}\n</pre></div>`);
covers("an unclosed pre", `hello <pre>\n\n${SECRET}`);
covers("a multi-line code tag in a sentence", `a <code>x\n${SECRET}</code> b`);
covers(
  "a fence inside an HTML block",
  `<div>\n\`\`\`\n${SECRET}\n\`\`\`\n</div>`,
);
covers("an inline span with a line break", `try \`a = 1\n${SECRET}\` now`);
covers("a long inline span", `try \`${SECRET}${"x".repeat(60)}\` now`);
covers(
  "a long inline span on a list item's second line",
  `- first\n  then \`${SECRET}${"x".repeat(60)}\``,
);
covers(
  "a long inline span in a quote",
  `> try \`${SECRET}${"x".repeat(60)}\`\n> more`,
);
covers("an image", `see ![shot](https://x.test/${SECRET}.png) here`);
covers("an HTML image", `<img src="https://x.test/${SECRET}.png">`);
covers(
  "a link to an uploaded file",
  `[solution.js](/v1/discussion-uploads/${SECRET}.js)`,
);
covers(
  "two blocks with prose between",
  `\`\`\`\n${SECRET}\n\`\`\`\nand\n\`\`\`\n${SECRET}\n\`\`\``,
  2,
);
covers("Windows line ends", `a\r\n\r\n\`\`\`\r\n${SECRET}\r\n\`\`\`\r\nb`);

await test("prose, links and short inline spans stay as written", () => {
  const content = `Use \`map.get(x)\` and \`<pre>\` or <code>i++</code>, see [docs](https://x.test).\n\n- a\n- b\n\n> quoted`;
  assert.deepEqual(coverCode(content), { content, coveredParts: 0 });
});

await test("an inline span of exactly 60 characters stays", () => {
  const content = `\`${"y".repeat(60)}\``;
  assert.deepEqual(coverCode(content), { content, coveredParts: 0 });
});

await test("a post of nothing but opened tags is covered at once", () => {
  // The longest a post may be. Each took from seconds to minutes.
  for (const post of [
    `<pre>${"<code".repeat(3_999)}`,
    `a ${"<code>".repeat(3_333)}`,
    `a ${"<code>".repeat(3_330)}</code>`,
    `a ${"<pre>".repeat(3_999)}`,
  ]) {
    const started = performance.now();
    coverCode(post);
    assert.ok(performance.now() - started < 2_000);
  }
});

await test("code that opens inside another's block and ends after it is covered whole", () => {
  const out = coverCode(
    `a <pre>x<code>y</pre> ${SECRET}${"x".repeat(60)}</code> b`,
  );
  assert.ok(!out.content.includes(SECRET));
});

await test("the prose around a block stays", () => {
  const out = coverCode(`before\n\n\`\`\`\n${SECRET}\n\`\`\`\n\nafter`);
  assert.equal(out.content, "before\n\n```covered\n```\n\nafter");
});

await test("a title loses only code-like spans", () => {
  assert.deepEqual(coverTitleCode("Why is `i++` wrong?"), {
    title: "Why is `i++` wrong?",
    coveredParts: 0,
  });
  assert.deepEqual(coverTitleCode(`Is \`${SECRET}${"x".repeat(60)}\` ok?`), {
    title: "Is … ok?",
    coveredParts: 1,
  });
});
