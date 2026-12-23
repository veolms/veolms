import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPlan, formatScreen } from "./output.mjs";

const runDir = ".tmp/test-changed/2026-12-21T06-30";
const empty = {
  runAll: false,
  runAllReasons: [],
  apiUnit: [],
  packageUnit: [],
  flows: [],
  journeys: [],
  reasons: new Map(),
  noTestsNeeded: [],
  notCoveredByJourney: [],
  ruleMissing: [],
};
const selection = {
  ...empty,
  apiUnit: ["apps/api/src/modules/x/x.service.test.ts"],
  flows: [
    "apps/api/test/flows/10-chat.flow.test.ts",
    "apps/api/test/flows/62-seed.flow.test.ts",
  ],
  reasons: new Map([
    [
      "apps/api/src/modules/x/x.service.test.ts",
      [
        "uses the changed file through apps/api/src/lib/a.ts -> apps/api/src/lib/b.ts -> apps/api/src/modules/x/x.service.test.ts",
      ],
    ],
  ]),
  notCoveredByJourney: ["apps/web/src/settings/QuietHours.tsx"],
};
const green = [
  {
    group: "api-unit",
    files: selection.apiUnit,
    ok: true,
    seconds: 3.1,
    failures: [],
    log: `${runDir}/logs/api-unit.log`,
  },
  {
    group: "flows",
    files: selection.flows,
    ok: true,
    seconds: 20.4,
    failures: [],
    log: `${runDir}/logs/flows.log`,
  },
];

test("all green: a header plus one line per group, plus coverage notes", () => {
  const lines = formatScreen(selection, green, runDir, 7).split("\n");
  assert.match(
    lines[0],
    /^test:changed {2}7 files changed -> 1 unit, 2 flow, 0 journey {2}\(plan: .*plan\.md\)$/,
  );
  assert.match(lines[1], /^PASS api-unit 1 files? 3\.1s$/);
  assert.match(lines[2], /^PASS flows 2 files 20\.4s$/);
  assert.equal(
    lines[3],
    "Not covered by any browser test: apps/web/src/settings/QuietHours.tsx",
  );
  assert.equal(lines.length, 4);
});

test("a failure shows file:line, the message and the log, in at most 10 lines", () => {
  const failing = [
    green[0],
    {
      ...green[1],
      ok: false,
      failures: [
        {
          name: "the seed takes a freshly migrated database",
          file: "apps/api/test/flows/62-seed.flow.test.ts",
          line: 56,
          message: Array.from(
            { length: 20 },
            (_, i) => `detail line ${i}`,
          ).join("\n"),
        },
      ],
    },
  ];
  const text = formatScreen(selection, failing, runDir, 7);
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith("FAIL flows"));
  assert.match(lines[start], /^FAIL flows 1 of 2 files 20\.4s$/);
  const block = lines.slice(
    start + 1,
    lines.findIndex((l) => l.startsWith("Not covered")),
  );
  assert.ok(block.length <= 10, `block has ${block.length} lines`);
  assert.ok(
    block.some((l) =>
      l.includes("apps/api/test/flows/62-seed.flow.test.ts:56"),
    ),
  );
  assert.ok(block.some((l) => l.includes("detail line 0")));
  assert.ok(block.some((l) => l.includes(`log: ${runDir}/logs/flows.log`)));
});

test("nothing to test says so in one line", () => {
  const text = formatScreen(
    { ...empty, noTestsNeeded: ["docs/a.md", "reports/b.md"] },
    [],
    runDir,
    2,
  );
  assert.equal(text, "test:changed  nothing to test (2 files need no tests)");
});

test("nothing to test says when no test uses a changed file", () => {
  const text = formatScreen(
    { ...empty, noTestsNeeded: ["docs/a.md"] },
    [],
    runDir,
    3,
  );
  assert.equal(
    text,
    "test:changed  nothing to test (3 files changed: 1 needs no tests, 2 used by no test)",
  );
});

test("run-everything reasons and missing rules are listed", () => {
  const text = formatScreen(
    {
      ...selection,
      runAll: true,
      runAllReasons: ["pnpm-lock.yaml changed"],
      ruleMissing: ["apps/api/src/modules/zzz/z.ts"],
    },
    green,
    runDir,
    2,
  );
  assert.match(text, /^Run everything because: pnpm-lock\.yaml changed$/m);
  assert.match(
    text,
    /^Used by the whole API, ran all flow tests: apps\/api\/src\/modules\/zzz\/z\.ts$/m,
  );
});

test("the plan lists each changed file and the import chain behind a unit test", () => {
  const plan = formatPlan(selection, [
    { path: "apps/api/src/lib/a.ts", status: "M" },
  ]);
  assert.match(plan, /M apps\/api\/src\/lib\/a\.ts/);
  assert.match(plan, /apps\/api\/src\/modules\/x\/x\.service\.test\.ts/);
  assert.match(
    plan,
    /apps\/api\/src\/lib\/a\.ts -> apps\/api\/src\/lib\/b\.ts/,
  );
});

test("two journeys that fail inside the same helper count as two failed files", () => {
  const journeys = [
    "apps/web/tests/journeys/01-sign-in.spec.ts",
    "apps/web/tests/journeys/05-staff-area.spec.ts",
  ];
  const failing = [
    {
      group: "journeys",
      files: journeys,
      ok: false,
      seconds: 9,
      failures: journeys.map((test) => ({
        name: "opens",
        file: "apps/web/tests/journeys/support/test.ts",
        test,
        line: 3,
        message: "boom",
      })),
      log: `${runDir}/logs/journeys.log`,
    },
  ];
  const text = formatScreen({ ...empty, journeys }, failing, runDir, 1);
  assert.match(text, /^FAIL journeys 2 of 2 files 9\.0s$/m);
  assert.ok(text.includes("apps/web/tests/journeys/support/test.ts:3"));
});

test("a hung group says that all its files run again, not how many failed", () => {
  const files = ["apps/api/src/a.test.ts", "apps/api/src/b.test.ts"];
  const selection = {
    apiUnit: files,
    packageUnit: [],
    flows: [],
    journeys: [],
    runAll: false,
    ruleMissing: [],
    notCoveredByJourney: [],
    noTestsNeeded: [],
  };
  const result = {
    group: "api-unit",
    files,
    ok: false,
    stopped: true,
    seconds: 900,
    failures: [{ name: "hung, not all tests ran", message: "stopped" }],
    log: "x.log",
  };
  assert.match(
    formatScreen(selection, [result], "run", 1),
    /FAIL api-unit hung, all 2 files run again next time 900\.0s/,
  );
});
