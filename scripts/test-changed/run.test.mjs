import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  atMostTwo,
  journeyFailures,
  makeRunDir,
  packageRuns,
  readJson,
  readJsonLines,
  runNode,
} from "./run.mjs";

test("journey failures come out of Playwright's JSON report with file, line and clean message", () => {
  const repoRoot = path.resolve("/repo");
  const report = {
    suites: [
      {
        title: "01-sign-in.spec.ts",
        file: "01-sign-in.spec.ts",
        specs: [
          {
            title: "signs in",
            ok: true,
            file: "01-sign-in.spec.ts",
            line: 5,
            tests: [],
          },
        ],
        suites: [
          {
            title: "wrong code",
            file: "01-sign-in.spec.ts",
            specs: [
              {
                title: "shows an error for a wrong code",
                ok: false,
                file: "01-sign-in.spec.ts",
                line: 40,
                tests: [
                  {
                    results: [
                      {
                        status: "failed",
                        error: {
                          message:
                            "\u001b[31mError: expect(locator).toBeVisible()\u001b[39m\nLocator: getByText('Wrong code')",
                          location: {
                            file: path.join(
                              repoRoot,
                              "apps/web/tests/journeys/01-sign-in.spec.ts",
                            ),
                            line: 52,
                            column: 7,
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(journeyFailures(report, repoRoot), [
    {
      name: "shows an error for a wrong code",
      file: "apps/web/tests/journeys/01-sign-in.spec.ts",
      test: "apps/web/tests/journeys/01-sign-in.spec.ts",
      line: 52,
      message:
        "Error: expect(locator).toBeVisible()\nLocator: getByText('Wrong code')",
    },
  ]);
});

test("package unit tests run per package, with tsx only when the package's own test script uses it", () => {
  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
  assert.deepEqual(
    packageRuns(
      [
        "packages/storage/src/index.test.ts",
        "packages/web-core/src/service-worker/a.test.js",
        "packages/video-player/src/b.test.ts",
        "packages/video-player/src/c/d.test.ts",
      ],
      repoRoot,
    ),
    [
      {
        group: "storage-unit",
        dir: "packages/storage",
        pre: [],
        files: ["packages/storage/src/index.test.ts"],
      },
      {
        group: "video-player-unit",
        dir: "packages/video-player",
        pre: ["--import", "tsx"],
        files: [
          "packages/video-player/src/b.test.ts",
          "packages/video-player/src/c/d.test.ts",
        ],
      },
      {
        group: "web-core-unit",
        dir: "packages/web-core",
        pre: [],
        files: ["packages/web-core/src/service-worker/a.test.js"],
      },
    ],
  );
});

test("a journey failure inside a helper still names its journey as the test to run again", () => {
  const repoRoot = path.resolve("/repo");
  const report = {
    suites: [
      {
        file: "05-staff-area.spec.ts",
        specs: [
          {
            title: "staff only",
            ok: false,
            file: "05-staff-area.spec.ts",
            line: 9,
            tests: [
              {
                results: [
                  {
                    status: "failed",
                    error: {
                      message: "boom",
                      location: {
                        file: path.join(
                          repoRoot,
                          "apps/web/tests/journeys/support/test.ts",
                        ),
                        line: 3,
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const [failure] = journeyFailures(report, repoRoot);
  assert.equal(failure.file, "apps/web/tests/journeys/support/test.ts");
  assert.equal(failure.test, "apps/web/tests/journeys/05-staff-area.spec.ts");
});

test("at most two test jobs run at once", async () => {
  let running = 0;
  let most = 0;
  const job = async (n) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 10));
    running -= 1;
    return n;
  };
  assert.deepEqual(
    await atMostTwo([1, 2, 3, 4, 5].map((n) => () => job(n))),
    [1, 2, 3, 4, 5],
  );
  assert.equal(most, 2);
});

test("two runs started in the same second get their own folders", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "run-dir-"));
  const first = makeRunDir(base, new Date("2026-12-21T06:30:00.001Z"));
  const second = makeRunDir(base, new Date("2026-12-21T06:30:00.999Z"));
  assert.notEqual(first, second);
  for (const dir of [first, second]) {
    assert.ok(fs.statSync(dir).isDirectory());
    assert.match(path.basename(dir), /^2026-12-21T06-30-00-/);
  }
});

// The command keeps printing until its children are up, so only its own start counts as silence.
const SILENT = 5000;

test("a command that goes silent is stopped, with every child, and its log says so", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "silent-"));
  const log = path.join(dir, "log.txt");
  const child =
    'require("fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)';
  const parent = `
    const fs = require("fs"), { spawn } = require("child_process");
    for (const [name, detached] of [["same.txt", false], ["own-group.txt", true]])
      spawn(process.execPath, ["-e", ${JSON.stringify(child)}, name], { detached, stdio: "ignore" });
    const up = (f) => fs.existsSync(f) && fs.readFileSync(f, "utf8") !== "";
    const giveUp = Date.now() + 60000; // then it falls silent, is stopped, and the test fails
    const t = setInterval(() => {
      console.log("starting");
      if (Date.now() > giveUp || (up("same.txt") && up("own-group.txt"))) clearInterval(t);
    }, 100);
    setInterval(() => {}, 1000);`;
  assert.deepEqual(
    await runNode(["-e", parent], { cwd: dir, log, silentMs: SILENT }),
    { code: 1, stopped: true },
  );
  assert.match(fs.readFileSync(log, "utf8"), /stopped: no output for/);
  for (const name of ["same.txt", "own-group.txt"]) {
    const pid = Number(fs.readFileSync(path.join(dir, name), "utf8"));
    const alive = () => {
      if (process.platform !== "win32") {
        const { stdout } = spawnSync("ps", ["-o", "stat=", "-p", String(pid)]);
        return /^\s*[^Z\s]/.test(stdout); // Z: dead, only not cleared away yet
      }
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    for (let i = 0; i < 25 && alive(); i++)
      await new Promise((r) => setTimeout(r, 200)); // Linux clears a dead process a moment later
    const survived = alive();
    if (survived) process.kill(pid, "SIGKILL");
    assert.ok(!survived, `the child of ${name} is still running`);
  }
});

test("a command that keeps printing is left alone past the silent limit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talking-"));
  const talk = `const end = Date.now() + ${SILENT + 1500}; const t = setInterval(() => { console.log("on"); if (Date.now() > end) clearInterval(t); }, 250)`;
  const log = path.join(dir, "log.txt");
  assert.deepEqual(
    await runNode(["-e", talk], { cwd: dir, log, silentMs: SILENT }),
    { code: 0, stopped: false },
  );
});

test("a results file cut off by a forced stop does not crash the tool", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cut-"));
  const file = path.join(dir, "cut.json");
  fs.writeFileSync(file, '{"suites":[{"sp');
  assert.equal(readJson(file), null);
  assert.equal(readJson(path.join(dir, "missing.json")), null);
  fs.writeFileSync(file, '{"name":"a"}\n{"name":"b');
  assert.deepEqual(readJsonLines(file), [{ name: "a" }]);
});
