import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { taskHtml } from "../task-html.ts";

const whole = /data-type="task">Read the whole task</;

describe("task html", () => {
  it("shows every line of a long task, and joins the lines of one paragraph", () => {
    const out = taskHtml(
      Array.from({ length: 10 }, (_, i) => `Line ${i + 1}.`).join("\n\n"),
    );
    for (let i = 1; i <= 10; i++) assert.ok(out.includes(`<p>Line ${i}.</p>`));
    assert.match(
      taskHtml("One long\nsentence."),
      /<p>One long sentence\.<\/p>/,
    );
  });

  it("a list stays a list, numbered or not", () => {
    assert.match(
      taskHtml("Do this:\n- first\n  and more\n- second"),
      /<p>Do this:<\/p><ul><li>first and more<\/li><li>second<\/li><\/ul>/,
    );
    assert.match(
      taskHtml("1. one\n2) two"),
      /<ol start="1"><li>one<\/li><li>two<\/li><\/ol>/,
    );
    // A list broken by code goes on with its own numbers.
    assert.match(
      taskHtml("1. one\n```\nx\n```\n2. two"),
      /<ol start="2"><li>two<\/li><\/ol>/,
    );
  });

  it("a fence keeps every character, in its own box", () => {
    const out = taskHtml(
      '```js\nif (a * b) {\n  __x(`hi`, "<y>");\n}\n\n// **not bold**\n```\nAfter.',
    );
    assert.ok(
      out.includes(
        '<div class="out">if (a * b) {\n  __x(`hi`, &quot;&lt;y&gt;&quot;);\n}\n\n// **not bold**</div>',
      ),
      out,
    );
    assert.match(out, /<p>After\.<\/p>/);
    // Indented inside a list, the list's own indent is not part of the code.
    assert.ok(
      taskHtml("- item\n  ```\n  a\n    b\n  ```").includes(
        '<div class="out">a\n  b</div>',
      ),
    );
    // Never closed: the rest is code, nothing is lost.
    assert.ok(taskHtml("```\nleft open").includes("left open</div>"));
  });

  it("an indented code block keeps its lines, in its own box", () => {
    const out = taskHtml(
      "Example:\n\n    add(1, 2); // 3\n      * two\n\tadd(2, 2); // 4\nAfter.",
    );
    assert.ok(
      out.includes(
        '<p>Example:</p><div class="out">add(1, 2); // 3\n  * two\nadd(2, 2); // 4</div><p>After.</p>',
      ),
      out,
    );
    // Indented under an open paragraph or list, a line only goes on with it.
    assert.match(taskHtml("One\n    two"), /<p>One two<\/p>/);
    assert.match(taskHtml("- one\n    two"), /<li>one two<\/li>/);
  });

  it('a nested list is drawn flat, and offers "Read the whole task"', () => {
    for (const task of [
      "- an object with\n  - name\n  - age",
      "1. one\n   - inside",
      "- one\n\n    - inside",
    ]) {
      assert.match(taskHtml(task), whole, task);
      assert.doesNotMatch(taskHtml(task), /class="out"/, task);
    }
    assert.doesNotMatch(taskHtml("- one\n- two"), whole);
  });

  it("inline code, bold words and headings lose their marks", () => {
    const out = taskHtml(
      "## Rules\nReturn `a ** b` for **every** number, not __dirname or 2**10 and 3**2.",
    );
    assert.match(out, /<h3>Rules<\/h3>/);
    assert.ok(
      out.includes(
        "<p>Return <code>a ** b</code> for <strong>every</strong> number, not __dirname or 2**10 and 3**2.</p>",
      ),
      out,
    );
  });

  it("everything else is text", () => {
    const out = taskHtml(
      '<script>alert(1)</script>\n- <img src=x onerror=1>\n`<b>`\n## <i>"h"</i>',
    );
    assert.doesNotMatch(out, /<script|<img|<b>|<i>/);
    assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(out, /<code>&lt;b&gt;<\/code>/);
    assert.doesNotMatch(taskHtml("a\u00000\u0000b"), /undefined|\u0000/);
  });

  it('offers "Read the whole task" only for a picture or a table', () => {
    assert.doesNotMatch(
      taskHtml("Just words, a | pipe\n---\nand code."),
      whole,
    );
    assert.doesNotMatch(taskHtml("```\n![x](y.png)\n| a |\n|---|\n```"), whole);
    const picture = taskHtml("Look:\n![The flow](https://x.dev/a.png)");
    assert.match(picture, whole);
    assert.match(picture, /Look: The flow/);
    assert.doesNotMatch(picture, /x\.dev/);
    assert.match(taskHtml('<img src="a.png">'), whole);
    const table = taskHtml("| a | b |\n|---|---|\n| 1 | 2 |");
    assert.match(table, whole);
    assert.ok(
      table.includes('<div class="out">| a | b |\n|---|---|\n| 1 | 2 |</div>'),
      table,
    );
    assert.match(taskHtml("a | b\n--|--\n1 | 2"), whole);
  });
});
