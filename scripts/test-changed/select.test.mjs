import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeFailed, selectTests, toRepoPath } from "./select.mjs";

const allTests = {
  apiUnit: [
    "apps/api/src/modules/x/x.service.test.ts",
    "apps/api/src/lib/y.test.ts",
  ],
  packageUnit: ["packages/video-player/src/p.test.ts"],
  flows: [
    "apps/api/test/flows/01-sign-in.flow.test.ts",
    "apps/api/test/flows/10-chat.flow.test.ts",
  ],
  journeys: [
    "apps/web/tests/journeys/01-sign-in.spec.ts",
    "apps/web/tests/journeys/15-chat-mentions.spec.ts",
  ],
};

const rules = {
  runAll: ["pnpm-lock.yaml", "**/package.json"],
  noTests: ["docs/**", "reports/**", "**/*.md"],
  areas: [
    {
      name: "chat",
      paths: ["apps/api/src/modules/chat/**", "apps/web/src/chat/**"],
      flows: ["apps/api/test/flows/10-chat.flow.test.ts"],
      journeys: ["apps/web/tests/journeys/15-chat-mentions.spec.ts"],
    },
  ],
};

const chain = [
  "apps/api/src/lib/a.ts",
  "apps/api/src/lib/b.ts",
  "apps/api/src/modules/x/x.service.ts",
];
const testsFor = (path) =>
  path === "apps/api/src/lib/a.ts"
    ? [{ test: "apps/api/src/modules/x/x.service.test.ts", chain }]
    : [];

const pick = (changed, extra = {}) =>
  selectTests({
    changed: changed.map((path) => ({ path, status: "M" })),
    testsFor,
    rules,
    lastFailed: [],
    allTests,
    ...extra,
  });

test("toRepoPath turns backslashes into slashes and drops ./", () => {
  assert.equal(toRepoPath(".\\apps\\api\\src\\x.ts"), "apps/api/src/x.ts");
  assert.equal(toRepoPath("./a/b.ts"), "a/b.ts");
});

test("lockfile change runs everything", () => {
  const s = pick(["pnpm-lock.yaml"]);
  assert.equal(s.runAll, true);
  assert.ok(s.runAllReasons.some((r) => r.includes("pnpm-lock.yaml")));
  assert.deepEqual(s.flows, allTests.flows);
  assert.deepEqual(s.journeys, allTests.journeys);
});

test("helper two levels up selects its test with the import chain as reason", () => {
  const s = pick(["apps/api/src/lib/a.ts"]);
  assert.deepEqual(s.apiUnit, ["apps/api/src/modules/x/x.service.test.ts"]);
  const why = s.reasons
    .get("apps/api/src/modules/x/x.service.test.ts")
    .join(" ");
  for (const file of chain)
    assert.ok(why.includes(file), `reason mentions ${file}`);
});

test("unmapped api file runs all flows and is reported", () => {
  const s = pick(["apps/api/src/modules/zzz/z.ts"]);
  assert.deepEqual(s.flows, allTests.flows);
  assert.deepEqual(s.ruleMissing, ["apps/api/src/modules/zzz/z.ts"]);
  assert.equal(s.runAll, false);
});

test("flowsFor narrows flows to the modules that use a helper", () => {
  const s = pick(["apps/api/src/lib/h.ts"], {
    flowsFor: () => ({
      flows: ["apps/api/test/flows/10-chat.flow.test.ts"],
      via: "used by module chat",
    }),
  });
  assert.deepEqual(s.flows, ["apps/api/test/flows/10-chat.flow.test.ts"]);
  assert.deepEqual(s.ruleMissing, []);
  assert.ok(
    s.reasons
      .get("apps/api/test/flows/10-chat.flow.test.ts")
      .join(" ")
      .includes("used by module chat"),
  );
});

test("a file the API never uses runs no flows and is not reported", () => {
  const s = pick(["packages/video-player/src/x.ts"], {
    flowsFor: () => ({ flows: [], via: "not used by the API" }),
  });
  assert.deepEqual(s.flows, []);
  assert.deepEqual(s.ruleMissing, []);
});

test("a package with its own journey rule still gets the flows that use it", () => {
  const s = pick(["packages/notes/src/x.ts"], {
    rules: {
      ...rules,
      areas: [
        {
          name: "notes",
          paths: ["packages/notes/**"],
          flows: [],
          journeys: ["apps/web/tests/journeys/19-lesson-notes.spec.ts"],
        },
      ],
    },
    flowsFor: () => ({
      flows: ["apps/api/test/flows/10-chat.flow.test.ts"],
      via: "used by API modules chat",
    }),
  });
  assert.deepEqual(s.flows, ["apps/api/test/flows/10-chat.flow.test.ts"]);
  assert.deepEqual(s.journeys, [
    "apps/web/tests/journeys/19-lesson-notes.spec.ts",
  ]);
});

test("a web-only package with no journey rule is reported as not covered", () => {
  const s = pick(["packages/web-core/src/x.js"], {
    flowsFor: () => ({ flows: [], via: "not used by the API" }),
  });
  assert.deepEqual(s.notCoveredByJourney, ["packages/web-core/src/x.js"]);
});

test("a package file no test imports runs that package's own unit tests", () => {
  const s = pick(["packages/video-player/src/fixtures/clip.json"], {
    flowsFor: () => ({ flows: [], via: "not used by the API" }),
  });
  assert.deepEqual(s.packageUnit, ["packages/video-player/src/p.test.ts"]);
});

test("the web app's and the VS Code extension's own unit tests are picked", () => {
  const web = "apps/web/src/lib/crop-picture.test.ts";
  const editor = "apps/vscode-extension/src/test/auth.test.ts";
  const s = pick([web, editor]);
  assert.deepEqual(s.packageUnit, [editor, web]);
});

test("an extension file no test imports runs the extension's own unit tests", () => {
  const editor = "apps/vscode-extension/src/test/auth.test.ts";
  const s = pick(["apps/vscode-extension/media/guide.html"], {
    allTests: {
      ...allTests,
      packageUnit: [...allTests.packageUnit, editor],
    },
  });
  assert.deepEqual(s.packageUnit, [editor]);
});

test("a hit in the web app does not stand in for the package's own unit tests", () => {
  const web = "apps/web/src/lib/crop-picture.test.ts";
  const s = pick(["packages/video-player/src/x.ts"], {
    testsFor: (file) => [{ test: web, chain: [file, web] }],
    flowsFor: () => ({ flows: [], via: "not used by the API" }),
  });
  assert.deepEqual(s.packageUnit, [web, "packages/video-player/src/p.test.ts"]);
});

test("a last failure whose file is gone is not run again", () => {
  const s = pick([], {
    lastFailed: [
      "apps/api/test/flows/99-gone.flow.test.ts",
      "apps/api/test/flows/10-chat.flow.test.ts",
    ],
  });
  assert.deepEqual(s.flows, ["apps/api/test/flows/10-chat.flow.test.ts"]);
});

test("unmapped web file is reported and runs no journeys", () => {
  const s = pick(["apps/web/src/x/Y.tsx"]);
  assert.deepEqual(s.journeys, []);
  assert.deepEqual(s.notCoveredByJourney, ["apps/web/src/x/Y.tsx"]);
});

test("a web file no rule covers runs the short set, and is still reported", () => {
  const short = "apps/web/tests/journeys/15-chat-mentions.spec.ts";
  const withShortSet = { rules: { ...rules, sharedWeb: [short] } };
  const s = pick(["apps/web/src/x/Y.tsx"], withShortSet);
  assert.deepEqual(s.journeys, [short]);
  assert.deepEqual(s.notCoveredByJourney, ["apps/web/src/x/Y.tsx"]);
  assert.deepEqual(pick(["docs/x.md"], withShortSet).journeys, []);
});

test("area rule picks its flows and journeys", () => {
  const s = pick(["apps/web/src/chat/Composer.tsx"]);
  assert.deepEqual(s.flows, ["apps/api/test/flows/10-chat.flow.test.ts"]);
  assert.deepEqual(s.journeys, [
    "apps/web/tests/journeys/15-chat-mentions.spec.ts",
  ]);
  assert.deepEqual(s.notCoveredByJourney, []);
});

test("contracts change runs all flows", () => {
  const s = pick(["packages/contracts/src/chat/index.ts"]);
  assert.deepEqual(s.flows, allTests.flows);
  assert.deepEqual(s.ruleMissing, []);
});

test("changed test file runs itself", () => {
  const s = pick([
    "apps/api/src/lib/y.test.ts",
    "apps/web/tests/journeys/01-sign-in.spec.ts",
  ]);
  assert.deepEqual(s.apiUnit, ["apps/api/src/lib/y.test.ts"]);
  assert.deepEqual(s.journeys, ["apps/web/tests/journeys/01-sign-in.spec.ts"]);
});

test("last failures run again", () => {
  const s = pick([], { lastFailed: ["packages/video-player/src/p.test.ts"] });
  assert.deepEqual(s.packageUnit, ["packages/video-player/src/p.test.ts"]);
});

test("docs and reports need no tests", () => {
  const s = pick(["docs/a.md", "reports/b.md"]);
  assert.equal(s.runAll, false);
  for (const list of [s.apiUnit, s.packageUnit, s.flows, s.journeys])
    assert.deepEqual(list, []);
  assert.deepEqual(s.noTestsNeeded, ["docs/a.md", "reports/b.md"]);
});

test("windows path behaves like the forward-slash path", () => {
  const s = pick(["apps\\api\\src\\modules\\zzz\\z.ts"]);
  assert.deepEqual(s.ruleMissing, ["apps/api/src/modules/zzz/z.ts"]);
});

test("onlyFailed runs only the last failures", () => {
  const s = pick(["pnpm-lock.yaml"], {
    onlyFailed: true,
    lastFailed: ["apps/api/test/flows/10-chat.flow.test.ts"],
  });
  assert.equal(s.runAll, false);
  assert.deepEqual(s.flows, ["apps/api/test/flows/10-chat.flow.test.ts"]);
  assert.deepEqual(s.apiUnit, []);
});

test("forceAll runs everything", () => {
  const s = pick([], { forceAll: true, forceAllReason: "asked with --all" });
  assert.equal(s.runAll, true);
  assert.deepEqual(s.runAllReasons, ["asked with --all"]);
  assert.deepEqual(s.apiUnit, allTests.apiUnit);
});

test("saving failures keeps one another run saved for a test this run did not run", () => {
  const known = new Set(["a.test.ts", "b.test.ts", "c.test.ts"]);
  // This run reran a (now green) and c (still red). b was saved by another run meanwhile.
  assert.deepEqual(
    mergeFailed({
      onDisk: ["a.test.ts", "b.test.ts", "gone.test.ts"],
      ran: new Set(["a.test.ts", "c.test.ts"]),
      failed: ["c.test.ts"],
      known,
    }),
    ["b.test.ts", "c.test.ts"],
  );
});
