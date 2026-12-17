import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runChecks } from "../index.ts";
import type { CheckInput } from "../types.ts";
import { runOnWebsiteSandboxDetailed } from "./website-runner.ts";

const harness = path.resolve(import.meta.dirname, "../harness.ts");
const dir = path.resolve(import.meta.dirname, "fixtures");

/** A fixture's verdicts may differ only when it says why (`knownDifference`). */
type Fixture = { note: string; knownDifference?: string; input: CheckInput };

const messageMismatches: string[] = [];
let failuresCompared = 0;

for (const name of readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .sort()) {
  const fixture = JSON.parse(
    readFileSync(path.join(dir, name), "utf8"),
  ) as Fixture;
  test(`${name}: the checker and the website give the same passed/failed for every test`, async () => {
    const [report, website] = await Promise.all([
      runChecks(fixture.input, { node: process.execPath, harness }),
      runOnWebsiteSandboxDetailed(fixture.input),
    ]);
    const checker = new Map(report.results.map((r) => [r.id, r]));
    assert.deepEqual([...checker.keys()].sort(), [...website.keys()].sort());
    const verdicts = (get: (id: string) => boolean) =>
      Object.fromEntries([...checker.keys()].sort().map((id) => [id, get(id)]));
    const mine = verdicts((id) => checker.get(id)!.passed);
    const theirs = verdicts((id) => website.get(id)!.passed);
    if (fixture.knownDifference) {
      assert.notDeepEqual(
        mine,
        theirs,
        `no longer differs: ${fixture.knownDifference}`,
      );
      return;
    }
    assert.deepEqual(mine, theirs, fixture.note);
    // Where both fail, matcher messages are only listed, never asserted.
    for (const id of checker.keys()) {
      const a = checker.get(id)!;
      const b = website.get(id)!;
      if (!a.passed) failuresCompared++;
      if (!a.passed && a.message !== b.message)
        messageMismatches.push(
          `${name} ${id}\n  checker: ${a.message}\n  website: ${b.message}`,
        );
    }
  });
}

test(
  "lists where the failure messages differ",
  { skip: process.env.PARITY_MESSAGES ? false : "set PARITY_MESSAGES=1" },
  () => {
    console.log(
      `${failuresCompared} failures compared;`,
      messageMismatches.join("\n") || "no message mismatches",
    );
  },
);
