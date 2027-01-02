import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { describe, it } from "node:test";

import {
  lastProcessors,
  limitProcessors,
} from "../../apps/web/tests/player-gate/support/machine.ts";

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

  it(
    "gives back the processors it had, not all of them",
    { skip: process.platform !== "linux" || os.cpus().length <= 3 },
    () => {
      const mask = (...change: string[]) =>
        execFileSync("taskset", ["-p", ...change, String(process.pid)], {
          encoding: "utf8",
        })
          .trim()
          .split(" ")
          .at(-1) ?? "";
      const all = mask();
      // Three of those this process may use, and the last two of them.
      const three = lastProcessors(BigInt(`0x${all.replaceAll(",", "")}`), 3);
      try {
        mask(three.toString(16));
        const limit = limitProcessors(2);
        assert.equal(
          BigInt(`0x${mask().replaceAll(",", "")}`),
          lastProcessors(three, 2),
        );
        limit.lift();
        assert.equal(BigInt(`0x${mask().replaceAll(",", "")}`), three);
      } finally {
        mask(all);
      }
    },
  );

  it("takes the last processors of those it may use", () => {
    assert.equal(lastProcessors(0b1111_0000n, 2), 0b1100_0000n);
    assert.equal(lastProcessors(0b0101_0001n, 2), 0b0101_0000n);
  });
});
