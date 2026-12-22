import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { whenTrusted } from "../trust.ts";

function setup(isTrusted: boolean) {
  const calls: string[] = [];
  const listeners = new Set<() => void>();
  whenTrusted(
    {
      isTrusted,
      onDidGrantWorkspaceTrust: (listener) => {
        listeners.add(listener);
        return { dispose: () => void listeners.delete(listener) };
      },
    },
    () => {
      calls.push("paused");
      return { dispose: () => void calls.push("pause over") };
    },
    () => void calls.push("start"),
  );
  const grant = () => {
    for (const listener of [...listeners]) listener();
  };
  return { calls, grant };
}

describe("waiting for trust", () => {
  it("a trusted folder starts at once and never pauses", () => {
    const { calls, grant } = setup(true);
    assert.deepEqual(calls, ["start"]);
    grant();
    assert.deepEqual(calls, ["start"]);
  });

  it("an untrusted folder pauses, and starts once when trusted", () => {
    const { calls, grant } = setup(false);
    assert.deepEqual(calls, ["paused"]);
    grant();
    assert.deepEqual(calls, ["paused", "pause over", "start"]);
    grant();
    assert.deepEqual(calls, ["paused", "pause over", "start"]);
  });

  it("a start that fails after trust was granted is told, not lost", async () => {
    const failed: unknown[] = [];
    let grant = () => {};
    const broken = new Error("broken");
    whenTrusted(
      {
        isTrusted: false,
        onDidGrantWorkspaceTrust: (listener) => {
          grant = listener;
          return { dispose: () => {} };
        },
      },
      () => ({ dispose: () => {} }),
      () => Promise.reject(broken),
      (error) => void failed.push(error),
    );
    grant();
    await new Promise(setImmediate);
    assert.deepEqual(failed, [broken]);
  });
});
