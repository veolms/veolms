import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { ShakaVideoEngine } from "../../engines/shaka/ShakaVideoEngine";
import { PlayerController } from "../PlayerController";

/** What nobody caught while `act` ran, as a page reports it. */
async function uncaughtDuring(act: () => Promise<void>): Promise<unknown[]> {
  const uncaught: unknown[] = [];
  const note = (reason: unknown) => uncaught.push(reason);
  process.on("unhandledRejection", note);
  try {
    await act();
    await sleep(10);
  } finally {
    process.off("unhandledRejection", note);
  }
  return uncaught;
}

describe("PlayerController.stop", () => {
  it("asks nothing of an engine that has no video element yet", async () => {
    const controller = new PlayerController(new ShakaVideoEngine());
    assert.deepEqual(await uncaughtDuring(() => controller.stop()), []);
    await controller.destroy();
  });
});
