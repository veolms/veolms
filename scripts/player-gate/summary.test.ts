import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { missingInput } from "../../apps/web/tests/player-gate/support/env.ts";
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
