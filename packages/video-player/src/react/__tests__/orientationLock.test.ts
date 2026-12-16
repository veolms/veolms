/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lockLandscapeWithRetry } from "../orientationLock";

const fast = { delayMs: 1 };

describe("lockLandscapeWithRetry", () => {
  it("asks again after a refusal until the lock is granted", async () => {
    let calls = 0;
    const held = await lockLandscapeWithRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error("refused");
      },
      () => assert.fail("must not unlock"),
      () => true,
      fast,
    );
    assert.equal(held, true);
    assert.equal(calls, 3);
  });

  it("gives up after the attempts are used", async () => {
    let calls = 0;
    const held = await lockLandscapeWithRetry(
      async () => {
        calls += 1;
        throw new Error("refused");
      },
      () => undefined,
      () => true,
      { attempts: 4, delayMs: 1 },
    );
    assert.equal(held, false);
    assert.equal(calls, 4);
  });

  it("stops asking once full screen was left", async () => {
    let calls = 0;
    let wanted = true;
    const held = await lockLandscapeWithRetry(
      async () => {
        calls += 1;
        wanted = false;
        throw new Error("refused");
      },
      () => undefined,
      () => wanted,
      fast,
    );
    assert.equal(held, false);
    assert.equal(calls, 1);
  });

  it("releases a lock granted after full screen was left", async () => {
    let wanted = true;
    let unlocked = 0;
    const held = await lockLandscapeWithRetry(
      async () => {
        wanted = false;
      },
      () => {
        unlocked += 1;
      },
      () => wanted,
      fast,
    );
    assert.equal(held, false);
    assert.equal(unlocked, 1);
  });
});
