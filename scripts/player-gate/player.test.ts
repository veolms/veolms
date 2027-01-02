import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { playedOn } from "../../apps/web/tests/player-gate/support/player.ts";
import type { GateSession } from "../../apps/web/tests/player-gate/support/session.ts";
import {
  emptyRecording,
  type Metrics,
} from "../../apps/web/tests/player-gate/support/types.ts";

describe("the end of a case", () => {
  it("is not measured when the page's readings stopped before it", async () => {
    const metrics: Metrics = {};
    const facts: Record<string, unknown> = {};
    const session = {
      recording: emptyRecording(),
      until: async () => false,
    } as unknown as GateSession;
    await playedOn({ session, metrics, facts }, Date.now() - 40_000);
    assert.equal(metrics.clockRatio, null);
    assert.equal(facts.noReadingAtEnd, true);
  });
});
