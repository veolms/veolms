/**
 * Where the gate runs and on what. Everything comes from environment
 * variables, or from `player-gate.local.json` beside this suite's README
 * (git-ignored; same names as keys). An environment variable wins.
 *
 * Nothing about a real site belongs in this repository: no address, no
 * lesson path.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const suiteDirectory = path.resolve(import.meta.dirname, "..");

function localFile(): Record<string, string> {
  try {
    const raw = JSON.parse(
      fs.readFileSync(
        path.join(suiteDirectory, "player-gate.local.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(raw).map(([key, value]) => [key, String(value)]),
    );
  } catch {
    return {};
  }
}

const local = localFile();
const read = (name: string): string | undefined => {
  const value = process.env[name] ?? local[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
};
const number = (name: string, fallback: number): number => {
  const value = Number(read(name));
  return Number.isFinite(value) && read(name) !== undefined ? value : fallback;
};

export type GateBrowser = "chrome" | "msedge" | "path";

export interface GateEnv {
  /** Origin of the site under test, without a trailing slash. */
  origin: string | null;
  /** Lesson paths, e.g. /learn/<course>/lecture-1. */
  lessons: string[];
  /** A lesson that plays as HLS (case 5). */
  hlsLesson: string | null;
  browser: GateBrowser;
  /** Program file of another Chromium browser (PLAYER_GATE_BROWSER_PATH). */
  browserPath: string | null;
  /** More switches for the browser, one per line (PLAYER_GATE_BROWSER_ARGS). */
  browserArgs: string[];
  /** Case results are written here, one folder per run. */
  resultsDirectory: string;
  /** Throwaway browser profiles are made (and removed) here. */
  profilesDirectory: string;
  /** No browser is started with less free memory than this. */
  minFreeGb: number;
  /** How long to wait for that much memory, in seconds. */
  memoryWaitSeconds: number;
  /** A known fault that no longer shows fails the run. */
  strict: boolean;
  /** Older-laptop case: what the page is told, and how many processors Chrome may use. */
  olderLaptop: {
    reportCores: number;
    reportMemoryGb: number;
    processors: number;
  };
  /**
   * Only with the gate's own lesson (fixture/serve.mjs), for the reload
   * cases: where the test asks for damaged pieces, and a lesson of the
   * course that the site refuses to play.
   */
  damageUrl: string | null;
  refusedLesson: string | null;
  /**
   * A fault put into the page by the test, to prove that the reload cases
   * see it (support/bad-player.ts). Such a run must end red.
   */
  badPlayer: string | null;
  /** Answer the site's own pages and scripts from this build folder. */
  buildDirectory: string | null;
  runId: string;
}

function browserChoice(): { browser: GateBrowser; browserPath: string | null } {
  const browserPath = read("PLAYER_GATE_BROWSER_PATH") ?? null;
  if (browserPath) return { browser: "path", browserPath };
  const name = (read("PLAYER_GATE_BROWSER") ?? "chrome").toLowerCase();
  if (name === "chrome" || name === "msedge") {
    return { browser: name, browserPath: null };
  }
  throw new Error(
    `PLAYER_GATE_BROWSER=${name} is not supported. The gate drives an installed Chromium browser: "chrome" (default) or "msedge", or any other by PLAYER_GATE_BROWSER_PATH. Firefox and Safari need Playwright's own browser builds, which this workspace does not download.`,
  );
}

function lessonPaths(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => (entry.startsWith("/") ? entry : `/${entry}`));
}

export function readGateEnv(): GateEnv {
  // One id for the whole run: the runner sets it, its workers inherit it.
  // Two runs begun in the same second must not share a folder.
  process.env.PLAYER_GATE_RUN_ID ??= `${new Date()
    .toISOString()
    .replace(/[:.]/gu, "-")
    .slice(0, 19)}-${randomBytes(3).toString("hex")}`;
  const origin = read("PLAYER_GATE_URL");
  const [reportCores, reportMemoryGb] = (
    read("PLAYER_GATE_OLDER_LAPTOP_REPORTS") ?? "4x8"
  )
    .split("x")
    .map(Number);
  return {
    origin: origin ? new URL(origin).origin : null,
    lessons: lessonPaths(read("PLAYER_GATE_LESSONS")),
    hlsLesson: lessonPaths(read("PLAYER_GATE_HLS_LESSON"))[0] ?? null,
    ...browserChoice(),
    browserArgs: (read("PLAYER_GATE_BROWSER_ARGS") ?? "")
      .split("\n")
      .filter(Boolean),
    resultsDirectory: path.resolve(
      read("PLAYER_GATE_RESULTS") ??
        path.join(suiteDirectory, "../../test-results/player-gate"),
    ),
    profilesDirectory: path.resolve(
      read("PLAYER_GATE_PROFILES") ??
        path.join(os.tmpdir(), "player-gate-profiles"),
    ),
    minFreeGb: number("PLAYER_GATE_MIN_FREE_GB", 1.5),
    memoryWaitSeconds: number("PLAYER_GATE_MEMORY_WAIT_S", 180),
    strict: read("PLAYER_GATE_STRICT") === "1",
    olderLaptop: {
      reportCores: reportCores || 4,
      reportMemoryGb: reportMemoryGb || 8,
      processors: number("PLAYER_GATE_OLDER_LAPTOP_PROCESSORS", 2),
    },
    damageUrl: read("PLAYER_GATE_DAMAGE_URL") ?? null,
    refusedLesson: lessonPaths(read("PLAYER_GATE_REFUSED_LESSON"))[0] ?? null,
    badPlayer: read("PLAYER_GATE_BAD_PLAYER") ?? null,
    buildDirectory: read("PLAYER_GATE_BUILD_DIR")
      ? path.resolve(read("PLAYER_GATE_BUILD_DIR") as string)
      : null,
    runId: process.env.PLAYER_GATE_RUN_ID,
  };
}

/**
 * What a run cannot do without, as a message, or null. A run that is not
 * told where to go must fail, not skip every case and end green.
 */
export function missingInput(
  env: Pick<GateEnv, "origin" | "lessons">,
): string | null {
  const missing = [
    env.origin ? "" : "PLAYER_GATE_URL",
    env.lessons.length ? "" : "PLAYER_GATE_LESSONS",
  ].filter(Boolean);
  return missing.length
    ? `${missing.join(" and ")} not set: the player gate has nothing to test against (see tests/player-gate/README.md)`
    : null;
}

/** "lecture-12" at the end of a lesson path gives 12. */
export function lessonNumber(lessonPath: string): number | null {
  const match = /(\d+)\/?$/u.exec(lessonPath);
  return match ? Number(match[1]) : null;
}

/** Two lessons of one course: the lesson list of the first shows the second. */
export function sameCourse(a: string, b: string): boolean {
  const course = (lessonPath: string) =>
    lessonPath.replace(/\/+$/u, "").split("/").slice(0, -1).join("/");
  return course(a) === course(b);
}
