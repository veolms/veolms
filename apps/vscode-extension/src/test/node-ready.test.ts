import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { nodeWords } from "../node-ready.ts";

describe("what Get started says about Node.js", () => {
  it("names the version that is there", () => {
    assert.deepEqual(nodeWords({ version: "v22.18.0" }), {
      ready: true,
      text: "Node.js 22.18.0 is ready.",
    });
    // As `node -v` prints it.
    assert.equal(
      nodeWords({ version: "v24.11.1\r\n" }).text,
      "Node.js 24.11.1 is ready.",
    );
  });

  it("says code still runs, and how to get it, when there is none", () => {
    for (const r of [{}, { version: "" }])
      assert.deepEqual(nodeWords(r), {
        ready: false,
        text: "Node.js is not on this computer yet. Your code still runs, with the copy inside VS Code. To use the node and npm commands yourself, install Node.js, then close and reopen VS Code.",
      });
  });
});
