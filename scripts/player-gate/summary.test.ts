import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import {
  missingInput,
  readGateEnv,
} from "../../apps/web/tests/player-gate/support/env.ts";
import { overlayProblem } from "../../apps/web/tests/player-gate/support/overlay.ts";
import summary from "../../apps/web/tests/player-gate/support/summary.ts";

describe("a run that tested less than it seems", () => {
  it("says what is missing when it is not told where to run", () => {
    assert.match(
      missingInput({ origin: null, lessons: ["/learn/c/lecture-1"] }) ?? "",
      /PLAYER_GATE_URL/u,
    );
    assert.match(
      missingInput({ origin: "https://site.example", lessons: [] }) ?? "",
      /PLAYER_GATE_LESSONS/u,
    );
    assert.equal(
      missingInput({
        origin: "https://site.example",
        lessons: ["/learn/c/lecture-1"],
      }),
      null,
    );
  });

  it("lists the cases that left no result", () => {
    const results = fs.mkdtempSync(path.join(os.tmpdir(), "gate-summary-"));
    const saved = { ...process.env };
    try {
      process.env.PLAYER_GATE_RESULTS = results;
      process.env.PLAYER_GATE_RUN_ID = "run";
      // Set for the reload cases on this computer, it would add those.
      process.env.PLAYER_GATE_DAMAGE_URL = "";
      process.env.PLAYER_GATE_PROFILES = path.join(results, "profiles");
      fs.mkdirSync(path.join(results, "run"));
      fs.writeFileSync(
        path.join(results, "run", "cold-start.json"),
        JSON.stringify({
          case: "cold-start",
          title: "1 cold start",
          status: "pass",
          metrics: {},
          checks: [],
        }),
      );
      summary();
      const written = JSON.parse(
        fs.readFileSync(path.join(results, "run", "summary.json"), "utf8"),
      ) as { notRun: string[] };
      assert.equal(written.notRun.length, 7);
      assert.ok(written.notRun.includes("line-cut"));
      assert.ok(!written.notRun.includes("cold-start"));
    } finally {
      process.env = saved;
      fs.rmSync(results, { recursive: true, force: true });
    }
  });

  it("lists every case when none left a result", () => {
    const results = fs.mkdtempSync(path.join(os.tmpdir(), "gate-summary-"));
    const saved = { ...process.env };
    try {
      process.env.PLAYER_GATE_RESULTS = results;
      process.env.PLAYER_GATE_RUN_ID = "empty";
      process.env.PLAYER_GATE_PROFILES = path.join(results, "profiles");
      process.env.PLAYER_GATE_DAMAGE_URL = "";
      summary();
      const written = JSON.parse(
        fs.readFileSync(path.join(results, "empty", "summary.json"), "utf8"),
      ) as { cases: unknown[]; notRun: string[] };
      assert.deepEqual(written.cases, []);
      assert.equal(written.notRun.length, 8);
    } finally {
      process.env = saved;
      fs.rmSync(results, { recursive: true, force: true });
    }
  });

  it("gives two runs of the same second a folder each", () => {
    const saved = process.env.PLAYER_GATE_RUN_ID;
    try {
      const ids = [0, 1].map(() => {
        delete process.env.PLAYER_GATE_RUN_ID;
        const { runId } = readGateEnv();
        // A worker of the same run keeps its id.
        assert.equal(readGateEnv().runId, runId);
        return runId;
      });
      assert.notEqual(ids[0], ids[1]);
    } finally {
      if (saved === undefined) delete process.env.PLAYER_GATE_RUN_ID;
      else process.env.PLAYER_GATE_RUN_ID = saved;
    }
  });

  it("does not take a build overlay with holes for a run of that build", () => {
    const report = {
      buildDirectory: "/build",
      shakaChunks: ["shaka-player-NEW.js"],
      pagesServed: 1,
      filesServed: 40,
      missing: [],
    };
    assert.equal(overlayProblem(report, "shaka-player-NEW.js"), null);
    assert.match(
      overlayProblem(report, "shaka-player-OLD.js") ?? "",
      /player library/u,
    );
    assert.match(overlayProblem(report, null) ?? "", /player library/u);
    assert.match(
      overlayProblem(
        { ...report, missing: ["/assets/gone.js"] },
        "shaka-player-NEW.js",
      ) ?? "",
      /does not have/u,
    );
  });
});
