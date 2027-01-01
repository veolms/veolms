/// <reference types="node" />
/** LIMITS.md says what the code says: a limit changes together with its row. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import "../engines/shaka/ShakaVideoEngine";
import "./limitFiles.mjs";

const table = new URL("../../LIMITS.md", import.meta.url);
const rows = [
  ...readFileSync(table, "utf8").matchAll(
    /^\| \[`([\w.]+)`\]\(([^)]+)\)\s*\| `([^`]+)`/gmu,
  ),
].map(([, name, file, value]) => ({ name: name!, file: file!, value: value! }));

/** The number a constant, or a field (`CONSTANT.field`), has in `text`. */
function written(text: string, name: string): string | undefined {
  const [field, ...owner] = name.split(".").reverse();
  const from = owner[0] ? text.indexOf(`const ${owner[0]} =`) : 0;
  return new RegExp(
    `(?:const ${field}(?:: number)? =|\\b${field}:)\\s*([\\d_ *.]+?)[;,]`,
    "u",
  ).exec(text.slice(from))?.[1];
}

describe("the table of the player's limits", () => {
  it("is read", () => {
    assert.ok(rows.length > 70, `${rows.length} rows`);
  });

  for (const { name, file, value } of rows) {
    it(`has ${name} as in the code`, () => {
      const source = new URL(file, table);
      assert.ok(existsSync(source), `${file} is gone`);
      assert.equal(written(readFileSync(source, "utf8"), name), value);
    });
  }
});
