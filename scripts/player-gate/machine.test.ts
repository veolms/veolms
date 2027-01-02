import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { describe, it } from "node:test";

import { limitProcessors } from "../../apps/web/tests/player-gate/support/machine.ts";

describe("the processor limit of the older-laptop case", () => {
  const usable = () => Number(execFileSync("nproc", { encoding: "utf8" }));

  it(
    "holds a program started under it to two processors, on Linux too",
    { skip: process.platform !== "linux" || os.cpus().length <= 2 },
    () => {
      const all = usable();
      const limit = limitProcessors(2);
      try {
        assert.equal(limit.applied, true, limit.note);
        assert.equal(usable(), 2);
      } finally {
        limit.lift();
      }
      assert.equal(usable(), all);
    },
  );
});
