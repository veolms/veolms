/**
 * Runs one case: checks the computer, starts a fresh browser, lets the case
 * drive the page, reads the recording, holds the numbers against the limits
 * table and writes the result as JSON.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { test as base, type TestInfo } from "@playwright/test";

import {
  blackWithoutLoader,
  commonMetrics,
  findJumps,
  pictureHeights,
  trackCodecs,
  trackHeights,
} from "./analysis.ts";
import { readGateEnv, type GateEnv } from "./env.ts";
import {
  describeVerdict,
  evaluate,
  type CaseId,
  type Verdict,
} from "./limits.ts";
import {
  freeDiskGb,
  freeMemoryGb,
  processorBusyPercent,
  waitForMemory,
} from "./machine.ts";
import { overlayProblem } from "./overlay.ts";
import { GateSession, type DeviceProfile } from "./session.ts";
import type { Metrics, Recording } from "./types.ts";

export interface CaseRun {
  env: GateEnv;
  session: GateSession;
  /** The lesson paths the case may use (PLAYER_GATE_LESSONS). */
  lessons: string[];
  /**
   * The case's own numbers. A case writes each one as soon as it has it, so
   * a case that stops half-way still reports what it measured. The common
   * numbers are added by the runner.
   */
  metrics: Metrics;
  /**
   * Anything else worth keeping with the result (menu labels, heights).
   * `notValid`, a reason: the case could not test anything here, through no
   * fault of the player.
   */
  facts: Record<string, unknown>;
}

export interface CaseDefinition {
  id: CaseId;
  device?: DeviceProfile;
  /** A reason not to run (missing input), or null. */
  skip?: (env: GateEnv) => string | null;
  /** Seconds the case itself may take, without the wait for memory. */
  budgetSeconds?: number;
  run: (run: CaseRun) => Promise<void>;
}

export interface CaseResult {
  case: CaseId;
  title: string;
  /** "not-valid": the computer was in no state to measure. */
  status: Verdict["status"] | "not-valid" | "error";
  reason?: string;
  runId: string;
  at: string;
  /** How many lessons the run was given. Never which, nor on what site. */
  target: { lessons: number; hlsLesson: boolean };
  /**
   * The site's own pages and files came from a local build folder, not from
   * the site: this is NOT a run of what is live.
   */
  overlay: boolean;
  overlayBuild?: unknown;
  browser: string;
  device: DeviceProfile;
  conditions: Record<string, unknown>;
  metrics: Metrics;
  checks: Verdict["checks"];
  facts: Record<string, unknown>;
}

function commonFacts(recording: Recording): Record<string, unknown> {
  const marks: Record<string, number> = {};
  for (const event of recording.events) {
    if (event.kind === "mark") marks[event.name] = (marks[event.name] ?? 0) + 1;
  }
  const first = recording.samples[0]?.w ?? 0;
  const at = (w: number) => Math.round((w - first) / 100) / 10;
  return {
    marks,
    pictureHeights: pictureHeights(recording.samples).map(
      (step) => `${step.height}p@${at(step.w)}s`,
    ),
    trackHeights: trackHeights(recording.samples).map(
      (step) => `${step.height}p@${at(step.w)}s`,
    ),
    codecs: trackCodecs(recording.samples),
    decoders: recording.decoders.map(
      (d) => `${d.name}${d.platform ? " (hardware)" : ""}@${at(d.w)}s`,
    ),
    jumps: findJumps(recording.samples, recording.actions),
    blackStretches: blackWithoutLoader(recording.samples).stretches.map(
      (stretch) => `${stretch.seconds}s@${at(stretch.w)}s`,
    ),
    readings: recording.samples.length,
    consoleErrors: recording.errors.slice(0, 8),
  };
}

function writeResult(env: GateEnv, result: CaseResult, recording?: Recording) {
  const directory = path.join(env.resultsDirectory, env.runId);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${result.case}.json`);
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  if (recording) {
    fs.writeFileSync(
      path.join(directory, `${result.case}.recording.json`),
      JSON.stringify(recording),
    );
  }
  return file;
}

/**
 * The browser of a case is closed, and its profile folder removed, by a
 * fixture: that also happens when the case runs into its time limit.
 */
export const test = base.extend<{ openSessions: GateSession[] }>({
  openSessions: async ({}, provide) => {
    const open: GateSession[] = [];
    await provide(open);
    for (const session of open) await session.close();
  },
});

/**
 * The body of a case's test: `test("1 cold start ...", gateCase({ ... }))`.
 * The test's title is the case's title in the results.
 */
export function gateCase(definition: CaseDefinition) {
  return async (
    { openSessions }: { openSessions: GateSession[] },
    testInfo: TestInfo,
  ): Promise<void> => {
    const title = testInfo.title;
    const env = readGateEnv();
    test.setTimeout(
      (env.memoryWaitSeconds + (definition.budgetSeconds ?? 240)) * 1000,
    );
    const device = definition.device ?? "this-computer";
    const skipReason = definition.skip?.(env) ?? null;
    test.skip(skipReason !== null, skipReason ?? "");

    const base: Omit<CaseResult, "status" | "metrics" | "checks" | "facts"> = {
      case: definition.id,
      title: title,
      runId: env.runId,
      at: new Date().toISOString(),
      target: {
        lessons: env.lessons.length,
        hlsLesson: env.hlsLesson !== null,
      },
      overlay: env.buildDirectory !== null,
      browser: env.browser === "path" ? String(env.browserPath) : env.browser,
      device,
      conditions: {},
    };

    // A starved computer gives no measurement.
    const memory = await waitForMemory(env.minFreeGb, env.memoryWaitSeconds);
    const disk = freeDiskGb(path.dirname(env.profilesDirectory));
    base.conditions = {
      freeMemoryGbBefore: memory.freeGb,
      waitedForMemoryS: memory.waitedSeconds,
      processorBusyPercentBefore: await processorBusyPercent(),
      // Linux and macOS; Windows reports 0.
      load1MinuteBefore: Math.round((os.loadavg()[0] ?? 0) * 100) / 100,
      freeDiskGb: disk,
    };
    const notValid = !memory.ok
      ? `low memory: ${memory.freeGb} GB free after waiting ${memory.waitedSeconds} s (needs ${env.minFreeGb} GB)`
      : disk !== null && disk < 1
        ? `disk nearly full: ${disk} GB free for the browser profile`
        : null;
    if (notValid) {
      writeResult(env, {
        ...base,
        status: "not-valid",
        reason: notValid,
        metrics: {},
        checks: [],
        facts: {},
      });
      throw new Error(`NOT VALID, no numbers taken: ${notValid}`);
    }

    const session = await GateSession.start({
      env,
      label: definition.id,
      device,
    });
    openSessions.push(session);
    const own: Pick<CaseRun, "metrics" | "facts"> = { metrics: {}, facts: {} };
    let runError: unknown = null;
    try {
      if (device === "older-laptop" && !session.processorsLimited) {
        // On all its processors this computer is no older laptop.
        own.facts.notValid = session.notes.at(0) ?? "no processor limit";
      } else {
        await definition.run({ env, session, lessons: env.lessons, ...own });
      }
    } catch (error) {
      runError = error;
    }
    const recording = session.finished();
    await session.close();

    if (session.overlay) base.overlayBuild = session.overlay;
    base.conditions = {
      ...base.conditions,
      freeMemoryGbAfter: freeMemoryGb(),
      processorBusyPercentAfter: await processorBusyPercent(),
      notes: session.notes,
    };
    const metrics: Metrics = { ...commonMetrics(recording), ...own.metrics };
    const facts = {
      ...commonFacts(recording),
      playerLibrary: session.library
        ? {
            ...session.library,
            fromBuildFolder: session.overlay
              ? session.overlay.shakaChunks.includes(session.library.file)
              : false,
          }
        : null,
      ...own.facts,
    };

    const notValidNow = own.facts.notValid;
    if (typeof notValidNow === "string") {
      writeResult(
        env,
        {
          ...base,
          status: "not-valid",
          reason: notValidNow,
          metrics,
          checks: [],
          facts,
        },
        recording,
      );
      throw new Error(`NOT VALID: ${notValidNow}`);
    }
    const overlayFault = session.overlay
      ? overlayProblem(session.overlay, session.library?.file ?? null)
      : null;
    runError ??= overlayFault
      ? new Error(`build overlay: ${overlayFault}`)
      : null;
    if (runError) {
      // Playwright puts the address it was opening into its messages.
      const reason = session.scrub(
        runError instanceof Error ? runError.message : String(runError),
      );
      const file = writeResult(
        env,
        {
          ...base,
          status: "error",
          reason: reason.slice(0, 400),
          metrics,
          checks: [],
          facts,
        },
        recording,
      );
      await testInfo.attach("result", { path: file });
      throw new Error(reason);
    }

    const verdict = evaluate(definition.id, metrics);
    const file = writeResult(
      env,
      {
        ...base,
        status: verdict.status,
        metrics,
        checks: verdict.checks,
        facts,
      },
      recording,
    );
    await testInfo.attach("result", { path: file });

    const lines = describeVerdict(verdict);
    for (const check of verdict.checks) {
      if (check.outcome === "pass") continue;
      testInfo.annotations.push({
        type: check.outcome,
        description: `${check.finding ? `finding ${check.finding}: ` : ""}${check.metric} = ${check.value}`,
      });
    }
    if (lines.length) {
      console.log(
        `\n[player gate] ${title}: ${verdict.status.toUpperCase()}\n${lines.map((line) => `  ${line}`).join("\n")}`,
      );
    }
    if (verdict.status === "fail") {
      throw new Error(
        `${lines.filter((line) => line.startsWith("FAIL")).join("\n")}\nresult: ${file}`,
      );
    }
    if (verdict.status === "unexpected-pass" && env.strict) {
      throw new Error(
        `PLAYER_GATE_STRICT: a known fault did not show.\n${lines.join("\n")}`,
      );
    }
  };
}
