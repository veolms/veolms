import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createBridgeHost } from "../bridge-host.ts";
import { LabFilesError } from "../lab-read.ts";

const LAB = crypto.randomUUID();
const RESULT = {
  files: [{ path: "index.js", content: "x" }],
  ignoredEdits: false,
};

function host(
  readLabFiles: (id: string) => Promise<typeof RESULT> = async () => RESULT,
) {
  const bridge = createBridgeHost({
    platform: () => ({ name: "VSCODE", version: "1" }),
    openFile: async () => {},
    readLabFiles,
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
  return { init, read };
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
