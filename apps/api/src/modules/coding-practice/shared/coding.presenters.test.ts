import assert from "node:assert/strict";
import { test } from "node:test";
import { presentVersion, type VersionRow } from "./coding.presenters.ts";

const row = (slow_solution_files: unknown) =>
  ({
    id: "version",
    version_number: 1,
    statement: "Solve it.",
    tests: { format: "cases", cases: [] },
    suite_hash: "hash",
    slow_solution_files,
  }) as unknown as VersionRow;

void test("without a slow answer its key is left out (an editor open since before it refuses new keys)", () => {
  assert.ok(!("slowSolutionFiles" in presentVersion(row([]))));
  const files = [{ path: "index.js", content: "slow" }];
  assert.deepEqual(presentVersion(row(files)).slowSolutionFiles, files);
});
