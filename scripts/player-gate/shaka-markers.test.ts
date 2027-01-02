import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";

import {
  SHAKA_PATCH_MARKERS,
  readShakaPatch,
} from "../../apps/web/tests/player-gate/support/shaka-markers.ts";

const repository = path.resolve(import.meta.dirname, "../..");
const { minifySync } = (await import(
  createRequire(path.join(repository, "apps/web/package.json")).resolve("vite")
)) as { minifySync: (name: string, source: string) => { code: string } };

// The file the web build bundles: Shaka's compiled build with the project's
// patch applied by the package manager.
const patched = readFileSync(
  createRequire(
    path.join(repository, "packages/video-player/package.json"),
  ).resolve("shaka-player"),
  "utf8",
);

// The patch's changes to that file: a line taken out, a line put in. One fix
// a line, but for SHARED_LINE below.
const compiledPart =
  readFileSync(
    path.join(repository, "patches/shaka-player@5.2.7.patch"),
    "utf8",
  ).split("diff --git a/lib/")[0] ?? "";
const linesWith = (sign: string) =>
  compiledPart
    .split("\n")
    .filter((line) => line.startsWith(sign) && !line.startsWith(sign.repeat(3)))
    .map((line) => line.slice(1));
const removed = linesWith("-");
const added = linesWith("+");

// Two fixes sit on one line of the compiled file: each by its own words.
const SHARED_LINE = [
  { added: "{l=b;var C=y;", removed: "{var C=y;" },
  { added: "(f===0||g===0)&&(f=1E9,g=0)", removed: "f===0&&(f=1,g=0)" },
];
const takeOut = (source: string, fix: { added: string; removed: string }) => {
  assert.equal(source.split(fix.added).length, 2, `once: ${fix.added}`);
  return source.replace(fix.added, () => fix.removed);
};
const isShared = (line: string) =>
  SHARED_LINE.every((fix) => line.includes(fix.added));
const fixes = added.flatMap((line, index) =>
  isShared(line) ? SHARED_LINE : [{ added: line, removed: removed[index]! }],
);

/** The patched file with the fix number `index` taken out again. */
const without = (source: string, index: number) =>
  takeOut(source, fixes[index]!);
const unpatched = fixes.reduce(
  (source, _line, index) => without(source, index),
  patched,
);

/** What the web build makes of it: names shortened, 9E4 written 9e4. */
const minified = (source: string) => minifySync("shaka.js", source).code;

const states = (source: string) =>
  readShakaPatch(source).markers.map((marker) => marker.state);
const all = (state: string) => SHAKA_PATCH_MARKERS.map(() => state);

describe("markers of the Shaka patch", () => {
  it("has one marker for each fix in the patch file", () => {
    assert.equal(added.length, removed.length);
    assert.equal(fixes.length, SHAKA_PATCH_MARKERS.length);
  });

  it("knows every change on the line that two fixes share", () => {
    const shared = added.findIndex(isShared);
    assert.notEqual(shared, -1);
    // Anything else changed there would be left over.
    assert.equal(SHARED_LINE.reduce(takeOut, added[shared]!), removed[shared]);
  });

  it("finds every marker in the patched file the build bundles", () => {
    assert.deepEqual(states(patched), all("patched"));
    assert.equal(readShakaPatch(patched).patched, true);
    assert.equal(readShakaPatch(patched).version, "5.2.7");
  });

  it("finds every marker missing once the fixes are taken out", () => {
    assert.deepEqual(states(unpatched), all("missing"));
    assert.equal(readShakaPatch(unpatched).patched, false);
  });

  it("tells each missing fix from the others", () => {
    const missing = fixes.map((_fix, index) => {
      const reading = readShakaPatch(without(patched, index));
      assert.equal(reading.patched, false);
      const ids = reading.markers
        .filter((marker) => marker.state !== "patched")
        .map((marker) => `${marker.id} ${marker.state}`);
      assert.equal(ids.length, 1);
      return ids[0];
    });
    assert.equal(new Set(missing).size, SHAKA_PATCH_MARKERS.length);
  });

  it("survives the web build's minifier, patched and unpatched", () => {
    assert.deepEqual(states(minified(patched)), all("patched"));
    assert.deepEqual(states(minified(unpatched)), all("missing"));
  });

  it("says unknown, not missing, for a file that is not this Shaka", () => {
    const reading = readShakaPatch("export const player = 1;");
    assert.equal(reading.patched, false);
    assert.deepEqual(
      reading.markers.map((marker) => marker.state),
      all("unknown"),
    );
    assert.equal(reading.version, null);
  });
});
