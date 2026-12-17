import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createBridgeHost, type BridgeHostDeps } from "../bridge-host.ts";
import { LabFilesError } from "../lab-read.ts";

const LAB = crypto.randomUUID();
const RESULT = {
  files: [{ path: "index.js", content: "x" }],
  ignoredEdits: false,
};

function host(
  readLabFiles: (id: string) => Promise<typeof RESULT> = async () => RESULT,
  extra: Partial<BridgeHostDeps> = {},
) {
  const bridge = createBridgeHost({
    platform: () => ({ name: "VSCODE", version: "1" }),
    openFile: async () => {},
    readLabFiles,
    labResult: async () => {},
    runLab: async () => {},
    ...extra,
  });
  let n = 0;
  const ask = async (operation: string, payload?: unknown, extra = {}) =>
    JSON.parse(
      (await bridge.handle(
        JSON.stringify({
          type: "request",
          id: `r${++n}`,
          operation,
          payload,
          ...extra,
        }),
      ))!,
    );
  const init = () => ask("init", {}, { protocolVersion: 1 });
  const read = (args?: unknown) =>
    ask("invoke", { path: "editor:readLabFiles", args });
  const result = (args?: unknown) =>
    ask("invoke", { path: "editor:labResult", args });
  const run = (args?: unknown) =>
    ask("invoke", { path: "editor:runLab", args });
  return { init, read, result, run };
}

describe("editor:readLabFiles", () => {
  it("is offered at init", async () => {
    const reply = await host().init();
    assert.ok(
      reply.result.capabilities.some(
        (c: { path: string; kind: string }) =>
          c.path === "editor:readLabFiles" && c.kind === "function",
      ),
    );
  });

  it("answers with the files from the dep", async () => {
    const h = host();
    await h.init();
    const reply = await h.read([LAB]);
    assert.equal(reply.status, "success");
    assert.deepEqual(reply.result, RESULT);
  });

  it("refuses arguments that are not one uuid", async () => {
    const h = host(async () => assert.fail("not called"));
    await h.init();
    for (const args of [undefined, [], [1], [LAB, LAB], ["not-a-uuid"], LAB]) {
      const reply = await h.read(args);
      assert.equal(reply.error.code, "INVALID_ARGUMENTS");
    }
  });

  it("passes on a plain error message", async () => {
    const h = host(async () => {
      throw new LabFilesError("m");
    });
    await h.init();
    const reply = await h.read([LAB]);
    assert.equal(reply.error.code, "READ_LAB_FILES_FAILED");
    assert.equal(reply.error.message, "m");
  });

  it("does not leak a local path from another error", async () => {
    const h = host(async () => {
      throw new Error("C:\\Users\\x\\secret");
    });
    await h.init();
    const reply = await h.read([LAB]);
    assert.equal(reply.error.message, "The lab's files could not be read.");
  });

  it("needs init first", async () => {
    const reply = await host().read([LAB]);
    assert.equal(reply.error.code, "NOT_INITIALISED");
  });
});

describe("editor:labResult", () => {
  it("is offered at init", async () => {
    const reply = await host().init();
    assert.ok(
      reply.result.capabilities.some(
        (c: { path: string; kind: string }) =>
          c.path === "editor:labResult" && c.kind === "function",
      ),
    );
  });

  it("hands a valid result to the dep and answers ack", async () => {
    const seen: unknown[] = [];
    const h = host(undefined, {
      labResult: async (...a: unknown[]) => void seen.push(a),
    });
    await h.init();
    for (const [passed, total] of [
      [0, 3],
      [3, 3],
    ])
      assert.equal((await h.result([LAB, { passed, total }])).status, "ack");
    assert.deepEqual(seen, [
      [LAB, 0, 3],
      [LAB, 3, 3],
    ]);
  });

  it("refuses anything else without calling the dep", async () => {
    const h = host(undefined, {
      labResult: async () => assert.fail("not called"),
    });
    await h.init();
    for (const args of [
      undefined,
      [],
      [LAB],
      ["nope", { passed: 1, total: 2 }],
      [LAB, { passed: 1 }],
      [LAB, { passed: -1, total: 2 }],
      [LAB, { passed: 1.5, total: 2 }],
      [LAB, { passed: 0, total: 0 }],
      [LAB, { passed: 3, total: 2 }],
      [LAB, { passed: "1", total: 2 }],
      [LAB, { passed: 1, total: 2 }, "x"],
    ])
      assert.equal((await h.result(args)).error.code, "INVALID_ARGUMENTS");
  });

  it("passes on a plain message from the dep, and hides other errors", async () => {
    const plain = host(undefined, {
      labResult: async () => {
        throw new LabFilesError("m");
      },
    });
    await plain.init();
    assert.equal(
      (await plain.result([LAB, { passed: 1, total: 2 }])).error.message,
      "m",
    );
    const other = host(undefined, {
      labResult: async () => {
        throw new Error("C:\\Users\\x");
      },
    });
    await other.init();
    assert.equal(
      (await other.result([LAB, { passed: 1, total: 2 }])).error.message,
      "The result could not be saved.",
    );
  });

  it("needs init first", async () => {
    const reply = await host().result([LAB, { passed: 1, total: 2 }]);
    assert.equal(reply.error.code, "NOT_INITIALISED");
  });
});

describe("editor:runLab", () => {
  it("is offered at init", async () => {
    const reply = await host().init();
    assert.ok(
      reply.result.capabilities.some(
        (c: { path: string; kind: string }) =>
          c.path === "editor:runLab" && c.kind === "function",
      ),
    );
  });

  it("runs the lab and answers ack", async () => {
    const seen: string[] = [];
    const h = host(undefined, { runLab: async (id) => void seen.push(id) });
    await h.init();
    assert.equal((await h.run([LAB])).status, "ack");
    assert.deepEqual(seen, [LAB]);
  });

  it("refuses arguments that are not one uuid, without calling the dep", async () => {
    const h = host(undefined, {
      runLab: async () => assert.fail("not called"),
    });
    await h.init();
    for (const args of [undefined, [], [1], [LAB, LAB], ["nope"], LAB])
      assert.equal((await h.run(args)).error.code, "INVALID_ARGUMENTS");
  });

  it("passes on a plain message from the dep", async () => {
    const h = host(undefined, {
      runLab: async () => {
        throw new LabFilesError("m");
      },
    });
    await h.init();
    const reply = await h.run([LAB]);
    assert.equal(reply.error.code, "RUN_LAB_FAILED");
    assert.equal(reply.error.message, "m");
  });

  it("needs init first", async () => {
    assert.equal((await host().run([LAB])).error.code, "NOT_INITIALISED");
  });
});
