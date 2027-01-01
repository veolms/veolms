/// <reference types="node" />
/** LIMITS.md says what the code says: a limit changes together with its row. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import "../engines/shaka/ShakaVideoEngine";
import "../react/PlayerController";
import "./limitFiles.mjs";

const table = new URL("../../LIMITS.md", import.meta.url);
const text = readFileSync(table, "utf8");
const rows = [
  ...text.matchAll(/^\| \[`([\w.]+)`\]\(([^)]+)\)\s*\| `([^`]+)`/gmu),
].map(([, name, file, value]) => ({ name: name!, file: file!, value: value! }));

/** What a constant, or a field of one (`CONSTANT.field`), is in `code`. */
function written(code: string, name: string): string | undefined {
  const [field, owner] = name.split(".").reverse();
  const from = owner ? code.indexOf(`const ${owner} =`) : 0;
  const within = owner
    ? code.slice(from, code.indexOf("\n}", from))
    : code.slice(from);
  return new RegExp(
    `(?:const ${field}(?:: number)? =|\\b${field}:)\\s*(\\[[\\d_, ]+\\]|[\\d_ *.]+?)(?: as const)?[;,]`,
    "u",
  ).exec(within)?.[1];
}

describe("the table of the player's limits", () => {
  it("is read whole", () => {
    assert.ok(rows.length > 0);
    assert.equal(rows.length, text.match(/^\| (?!Limit |-)/gmu)?.length);
  });

  for (const { name, file, value } of rows) {
    it(`has ${name} as in the code`, () => {
      const source = new URL(file, table);
      assert.ok(existsSync(source), `${file} is gone`);
      assert.equal(written(readFileSync(source, "utf8"), name), value);
    });
  }
});
