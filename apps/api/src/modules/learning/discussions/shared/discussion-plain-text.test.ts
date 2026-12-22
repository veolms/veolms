import assert from "node:assert/strict";
import { test } from "node:test";

import { extractPlainText } from "./discussion.utils.ts";

void test("ordinary Markdown and HTML read as plain text", () => {
  assert.equal(
    extractPlainText(
      '# Title\n<p class="a">Hello <b>there</b></p>\n![a cat](https://x.test/cat.png) and [the docs](https://x.test/a?b=1) (see [1]) [docs](/d) [note]',
    ),
    "Title Hello there a cat and the docs (see [1]) docs [note]",
  );
});

void test("text made to make the patterns backtrack is read quickly", () => {
  for (const unit of ["<", "[", "![", "[a]("]) {
    const hostile = unit.repeat(100_000 / unit.length);
    const started = performance.now();
    extractPlainText(hostile);
    const took = performance.now() - started;
    assert.ok(took < 1_000, `${unit} took ${Math.round(took)} ms`);
  }
});
