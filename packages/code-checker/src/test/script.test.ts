import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import type { CodingFile } from "@veolms/contracts";
import { runAsNode, runChecks } from "../index.ts";
import type { CheckInput } from "../types.ts";

const harness = path.resolve(import.meta.dirname, "../harness.ts");
const file = (p: string, content: string): CodingFile => ({ path: p, content });

type Listed = { id: string; name: string; hidden?: boolean };

function lab(
  files: CodingFile[],
  source: string,
  tests: Listed[],
  entry = "index.js",
  timeoutMs?: number,
): CheckInput {
  return {
    kind: "node",
    files,
    entry: { file: entry },
    tests: {
      format: "script",
      source,
      tests: tests.map((t) => ({ hidden: false, ...t })),
      timeoutMs,
    },
  };
}

const run = (input: CheckInput) =>
  runChecks(input, { node: process.execPath, harness });

const FIXED_COPY = "Your server must listen on process.env.PORT.";

test("gives each test the website's id: slug of the name, duplicates get -2", async () => {
  const report = await run(
    lab(
      [file("index.js", "")],
      `test("Adds numbers", () => expect(1+1).toBe(2));
       test("Adds numbers", () => expect(1+1).toBe(3));`,
      [
        { id: "adds-numbers", name: "Adds numbers" },
        { id: "adds-numbers-2", name: "Adds numbers" },
      ],
    ),
  );
  assert.deepEqual(
    report.results.map((r) => [r.id, r.passed]),
    [
      ["adds-numbers", true],
      ["adds-numbers-2", false],
    ],
  );
});

test('matches results to content.tests ids and reports a test missing from the source as failed with "This check is no longer in the test file."', async () => {
  const report = await run(
    lab([file("index.js", "")], `test("Here", () => {});`, [
      { id: "here", name: "Here" },
      { id: "gone", name: "Gone" },
    ]),
  );
  assert.equal(report.results[0]!.passed, true);
  assert.equal(report.results[1]!.id, "gone");
  assert.equal(report.results[1]!.passed, false);
  assert.equal(
    report.results[1]!.message,
    "This check is no longer in the test file.",
  );
});

test("toEqual, toThrow, toHaveBeenCalledWith and resolves behave as on the website", async () => {
  const source = `
    test("eq ok", () => expect({a:[1]}).toEqual({a:[1]}));
    test("eq bad", () => expect({a:1}).toEqual({a:2}));
    test("throw ok", () => expect(() => { throw new Error("boom"); }).toThrow("boom"));
    test("throw bad", () => expect(() => 1).toThrow());
    test("called ok", () => { const f = fn(); f(1, "a"); expect(f).toHaveBeenCalledWith(1, "a"); });
    test("called bad", () => { const f = fn(); f(1); expect(f).toHaveBeenCalledWith(2); });
    test("resolves ok", () => expect(Promise.resolve(3)).resolves.toBe(3));
    test("resolves bad", () => expect(Promise.resolve(3)).resolves.toBe(4));
  `;
  const names = [
    "eq ok",
    "eq bad",
    "throw ok",
    "throw bad",
    "called ok",
    "called bad",
    "resolves ok",
    "resolves bad",
  ];
  const report = await run(
    lab(
      [file("index.js", "")],
      source,
      names.map((name) => ({ id: name.replace(" ", "-"), name })),
    ),
  );
  const messages = report.results.map((r) => (r.passed ? "ok" : r.message));
  assert.deepEqual(messages, [
    "ok",
    'AssertionError: Expected {"a":2}, got {"a":1}.',
    "ok",
    "AssertionError: Expected it to throw an error.",
    "ok",
    "AssertionError: Expected a call with [2], got [[1]].",
    "ok",
    "AssertionError: Expected 4, got 3.",
  ]);
});

test("run() returns stdout, stderr and the exit code of the entry program", async () => {
  const report = await run(
    lab(
      [
        file(
          "index.js",
          `console.log("hi " + process.argv[2]); console.error("oops"); process.exitCode = 3;`,
        ),
      ],
      `test("runs", async () => {
         const r = await run(["Asha"]);
         expect(r).toEqual({ stdout: "hi Asha\\n", stderr: "oops\\n", exitCode: 3 });
       });`,
      [{ id: "runs", name: "runs" }],
    ),
  );
  assert.equal(report.results[0]!.passed, true, report.results[0]!.message);
});

test("run() stops a program still running after waitMs and returns exitCode null", async () => {
  const report = await run(
    lab(
      [file("index.js", `console.log("up"); setInterval(() => {}, 1000);`)],
      `test("stops", async () => {
         const r = await run([], { waitMs: 300 });
         expect(r.exitCode).toBe(null);
         expect(r.stdout).toBe("up\\n");
       });`,
      [{ id: "stops", name: "stops" }],
    ),
  );
  assert.equal(report.results[0]!.passed, true, report.results[0]!.message);
});

test("each test gets fresh modules: a counter module starts at 0 in every test", async () => {
  const report = await run(
    lab(
      [
        file("index.js", ""),
        file("counter.js", "let n = 0; exports.next = () => ++n;"),
      ],
      `test("one", () => { expect(require("./counter").next()).toBe(1); });
       test("two", () => { expect(require("./counter").next()).toBe(1); });`,
      [
        { id: "one", name: "one" },
        { id: "two", name: "two" },
      ],
    ),
  );
  assert.deepEqual(
    report.results.map((r) => r.passed),
    [true, true],
    JSON.stringify(report.results),
  );
});

const SERVER = `
  const http = require("node:http");
  http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url === "/health" ? { ok: true } : { ok: false }));
  }).listen(Number(process.env.PORT), process.env.HOST);
`;

test("server() starts the entry with PORT and answers requests", async () => {
  const report = await run(
    lab(
      [file("server.js", SERVER)],
      `test("health", async () => {
         const s = await server();
         const r = await s.request("/health");
         expect(r.status).toBe(200);
         expect(r.json()).toEqual({ ok: true });
       });`,
      [{ id: "health", name: "health" }],
      "server.js",
    ),
  );
  assert.equal(report.results[0]!.passed, true, report.results[0]!.message);
});

test(`a server on a fixed port fails with "${FIXED_COPY}"`, async () => {
  const dummy = net.createServer();
  await new Promise<void>((r) => dummy.listen(3000, "127.0.0.1", r));
  let touched = false;
  dummy.on("connection", () => (touched = true));
  try {
    const report = await run(
      lab(
        [
          file(
            "server.js",
            `require("node:http").createServer(() => {}).listen(3000);`,
          ),
        ],
        `test("fixed", async () => { await server(); });`,
        [{ id: "fixed", name: "fixed" }],
        "server.js",
      ),
    );
    assert.equal(report.results[0]!.passed, false);
    assert.equal(report.results[0]!.message, FIXED_COPY);
    assert.equal(touched, false);
  } finally {
    dummy.close();
  }
});

test('a server that never listens fails after 5 s with "Your server did not start listening within 5 s."', async () => {
  const report = await run(
    lab(
      [file("server.js", `setInterval(() => {}, 1000);`)],
      `test("idle", async () => { await server(); });`,
      [{ id: "idle", name: "idle" }],
      "server.js",
    ),
  );
  assert.equal(
    report.results[0]!.message,
    "Your server did not start listening within 5 s.",
  );
});

test("hidden tests are run and flagged hidden", async () => {
  const report = await run(
    lab(
      [file("index.js", "")],
      `test.hidden("secret", () => expect(1).toBe(2));`,
      [{ id: "secret", name: "secret", hidden: true }],
    ),
  );
  assert.equal(report.results[0]!.hidden, true);
  assert.equal(report.results[0]!.passed, false);
});

test("a syntax error in the learner file fails every check with the website's load-error text", async () => {
  const report = await run(
    lab(
      [file("index.js", "export const x = ;")],
      `test("a", () => {}); test("b", () => {});`,
      [
        { id: "a", name: "a" },
        { id: "b", name: "b" },
      ],
    ),
  );
  assert.equal(report.results.length, 2);
  for (const result of report.results) {
    assert.equal(result.passed, false);
    assert.match(result.message ?? "", /^SyntaxError: /);
    assert.equal(result.file, "index.js");
  }
});

test("VS Code's own program is started as node, down to the learner's program", async () => {
  assert.deepEqual(runAsNode(process.execPath), {});
  Object.defineProperty(process.versions, "electron", {
    value: "43.0.0",
    configurable: true,
  });
  try {
    assert.deepEqual(runAsNode("node"), {});
    const report = await run(
      lab(
        [file("index.js", "console.log(process.env.ELECTRON_RUN_AS_NODE);")],
        `test("as node", async () => expect((await run()).stdout.trim()).toBe("1"));`,
        [{ id: "as-node", name: "as node" }],
      ),
    );
    assert.equal(report.results[0]?.passed, true, JSON.stringify(report));
  } finally {
    delete (process.versions as Record<string, unknown>).electron;
  }
});

test("a server that needs a missing package names it", async () => {
  const report = await run(
    lab(
      [file("index.js", `require("express")().listen(process.env.PORT);`)],
      `test("up", async () => { await server(); });`,
      [{ id: "up", name: "up" }],
    ),
  );
  assert.match(
    report.results[0]?.message ?? "",
    /Cannot find module 'express'$/,
  );
});
