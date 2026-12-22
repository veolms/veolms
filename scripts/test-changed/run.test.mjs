import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  atMostTwo,
  journeyFailures,
  makeRunDir,
  packageRuns,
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

test("a command that goes silent is stopped, with its children, and its log says so", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "silent-"));
  const log = path.join(dir, "log.txt");
  const pidFile = path.join(dir, "pid.txt");
  const child = `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`;
  const parent = `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}]); setInterval(() => {}, 1000)`;
  assert.deepEqual(
    await runNode(["-e", parent], { cwd: dir, log, silentMs: 3000 }),
    { code: 1, stopped: true },
  );
  assert.match(fs.readFileSync(log, "utf8"), /stopped: no output for/);
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 25 && alive(); i++)
    await new Promise((r) => setTimeout(r, 200)); // Linux clears a dead process a moment later
  assert.ok(!alive(), "the child is still running");
});

test("a command that keeps printing is left alone past the silent limit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talking-"));
  const talk = `let n = 0; const t = setInterval(() => { console.log(n); if (++n === 12) clearInterval(t); }, 250)`;
  const log = path.join(dir, "log.txt");
  assert.deepEqual(
    await runNode(["-e", talk], { cwd: dir, log, silentMs: 1500 }),
    { code: 0, stopped: false },
  );
});
