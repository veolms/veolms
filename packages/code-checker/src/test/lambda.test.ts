import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  existsSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { pathToFileURL } from "node:url";
import type { CheckInput, CheckReport } from "../types.ts";

const root = path.resolve(import.meta.dirname, "../..");
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8"),
  ).input as CheckInput;

let handler: (event: CheckInput) => Promise<CheckReport>;

before(async () => {
  const built = spawnSync(process.execPath, ["build-dist.ts"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(built.status, 0, built.stderr || built.stdout);
  handler = (
    await import(pathToFileURL(path.join(root, "dist/lambda/index.mjs")).href)
  ).handler;
});

test("the built Lambda handler passes fixture 01 and fails fixture 02", async () => {
  const passing = await handler(fixture("01-correct-solution.json"));
  assert.equal(passing.error, undefined);
  assert.ok(passing.results.length > 0);
  assert.ok(passing.results.every((r) => r.passed));
  const failing = await handler(fixture("02-starter-fails.json"));
  assert.ok(failing.results.some((r) => !r.passed));
});

test("the handler clears an old veo-check folder before it runs", async () => {
  const old = path.join(tmpdir(), `veo-check-old-${process.pid}`);
  mkdirSync(old, { recursive: true });
  writeFileSync(path.join(old, "left.txt"), "x");
  const longAgo = new Date(Date.now() - 3_600_000);
  utimesSync(old, longAgo, longAgo);
  await handler(fixture("01-correct-solution.json"));
  assert.equal(existsSync(old), false);
});
