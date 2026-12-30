/// <reference types="node" />
import assert from "node:assert/strict";
import { it } from "node:test";

import { ShakaVideoEngine } from "../../engines/shaka/ShakaVideoEngine";
import { PlayerController } from "../PlayerController";

it("a player stopped before it has its video element reports no error", async () => {
  const uncaught: unknown[] = [];
  const listen = (reason: unknown) => uncaught.push(reason);
  process.on("unhandledRejection", listen);
  try {
    await new PlayerController(new ShakaVideoEngine()).stop();
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    process.off("unhandledRejection", listen);
  }
  assert.deepEqual(uncaught, []);
});
