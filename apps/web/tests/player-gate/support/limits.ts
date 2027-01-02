/**
 * THE limits of the player gate, in one table.
 *
 * Two kinds:
 *   "fault"  something that must not happen at all (a reload, a jump, a
 *            refused request, black without a loader). Hard: no tolerance.
 *   "time"   how long something may take. Wide on purpose: the computer
 *            that runs the gate is a laptop with other work on it, not a
 *            lab. A time limit catches "three times slower", not "a little
 *            slower".
 *
 * A known fault that is not fixed yet is listed under `knownFaults`, by
 * the finding's number in the December 2026 player audit. There is none
 * today. While a known
 * fault shows, the case stays green and says so. THE CHANGE THAT FIXES A
 * FINDING REMOVES ITS ENTRY HERE, in the same commit: from then on the limit
 * is hard. When a known fault does not show in a run, the gate says so
 * loudly ("UNEXPECTED PASS"): that is how a landed fix is noticed. With
 * PLAYER_GATE_STRICT=1 that also fails the run.
 */
import type { Metrics } from "./types.ts";

export type CaseId =
  | "cold-start"
  | "lesson-change"
  | "hover-then-click"
  | "older-laptop"
  | "hls-pick-360"
  | "line-cut"
  | "pause-cycles"
  | "pick-then-auto"
  | "reload"
  | "reload-error"
  | "reload-then-change"
  | "reload-then-refused"
  | "reload-access-lost";

export const ALL_CASES: CaseId[] = [
  "cold-start",
  "lesson-change",
  "hover-then-click",
  "older-laptop",
  "hls-pick-360",
  "line-cut",
  "pause-cycles",
  "pick-then-auto",
];

/**
 * The cases that make the player load the lesson it plays again (a damaged
 * piece, see cases/09). They need the gate's own lesson, and have their own
 * limits: one reload is what they ask for, and the black time of today's
 * reload is measured, not limited, until the player keeps the picture.
 */
export const RELOAD_CASES: CaseId[] = [
  "reload",
  "reload-error",
  "reload-then-change",
  "reload-then-refused",
  "reload-access-lost",
];
export const EVERY_CASE: CaseId[] = [...ALL_CASES, ...RELOAD_CASES];
/** The reload cases in which the lesson plays on at the end. */
const RELOAD_PLAYS: CaseId[] = ["reload", "reload-then-change"];

export interface KnownFault {
  /** Number of the finding in the audit, e.g. "3.27". */
  finding: string;
  cases: CaseId[];
  note: string;
  /**
   * The fault does not show in every run even unfixed. A run without it is
   * then no news, and is not reported as an unexpected pass.
   */
  sometimes?: boolean;
  /**
   * The largest number this fault explains (for a limit with `max`). More
   * than that is another fault and fails: "a moment of black before the
   * first frame" must not excuse a player that stayed black.
   */
  upTo?: number;
  /** Applies only in a run where this number of the case is 1. */
  onlyWhen?: string;
}

export interface Limit {
  metric: string;
  kind: "fault" | "time";
  /** In plain words, what the number is. */
  what: string;
  cases: CaseId[];
  max?: number;
  min?: number;
  /**
   * A case that could not measure the number passes this limit. Without it
   * "not measured" fails: a gate must not go green by not looking.
   */
  optional?: boolean;
  knownFaults?: KnownFault[];
}

const NORMAL_COMPUTER: CaseId[] = ALL_CASES.filter(
  (id) => id !== "older-laptop",
);

/** Cases whose last watch period is ten seconds or less. */
const SHORT_WATCH: CaseId[] = ["line-cut", "pause-cycles"];

export const LIMITS: Limit[] = [
  // ------------------------------------------------ faults, in every case
  {
    metric: "pageReloads",
    kind: "fault",
    what: "times the page was loaded again under the learner",
    cases: ALL_CASES,
    max: 0,
  },
  {
    metric: "refusedUnhealed",
    kind: "fault",
    what: "lesson-file requests refused (401/403) and not served on a later try",
    cases: ALL_CASES,
    max: 0,
  },
  {
    metric: "blackNoLoaderOverS",
    kind: "fault",
    what: "seconds of black player with no loader, beyond 1.5 s at a time (the loader is due after 0.5 s)",
    cases: ALL_CASES,
    max: 0,
  },
  {
    metric: "blackAfterLoaderS",
    kind: "fault",
    what: "black between a loader that went off and the picture, in seconds, all added up",
    cases: ALL_CASES,
    max: 0.5,
  },
  {
    metric: "playheadJumps",
    kind: "fault",
    what: "steps of the playhead over 2 s that no seek explains",
    cases: ALL_CASES,
    max: 0,
  },
  {
    metric: "lessonReloads",
    kind: "fault",
    what: "times the player loaded the same lesson again in one page",
    cases: ALL_CASES.filter((id) => id !== "line-cut"),
    max: 0,
  },
  {
    metric: "lessonReloads",
    kind: "fault",
    what: "times the player loaded the same lesson again in one page; one is by design when the error screen was up as the line returned",
    cases: ["line-cut"],
    max: 1,
  },
  {
    metric: "qualityStepsDown",
    kind: "fault",
    what: "times the player lowered the quality for a slow picture on a computer that is not slow",
    cases: NORMAL_COMPUTER,
    max: 0,
  },
  {
    metric: "frozenPictureS",
    kind: "fault",
    what: "longest time the playhead moved while no frame was drawn (a frozen picture under running sound), in seconds",
    cases: ALL_CASES,
    max: 2,
  },

  // ---------------------------------------------- faults of single cases
  {
    metric: "caseReady",
    kind: "fault",
    what: "the case reached the state it tests (1 = yes); without this a known fault could cover for a case that tested nothing",
    cases: [
      "lesson-change",
      "hover-then-click",
      "hls-pick-360",
      "line-cut",
      "pause-cycles",
      "pick-then-auto",
    ],
    min: 1,
  },
  {
    metric: "playerLibraryPatched",
    kind: "fault",
    what: "the player library the page loaded carries every marker of the project's Shaka patch (1 = yes)",
    cases: ["cold-start"],
    min: 1,
  },
  {
    metric: "notH264Readings",
    kind: "fault",
    what: "readings in which the older laptop played anything but H.264 (it has no AV1 hardware; software AV1 is finding 3.2)",
    cases: ["older-laptop"],
    max: 0,
  },
  {
    metric: "heightLostAfterCycles",
    kind: "fault",
    what: "lines of picture height lost after three pause/play cycles",
    cases: ["pause-cycles"],
    max: 0,
  },
  {
    metric: "autoBackToFullS",
    kind: "fault",
    what: "seconds from picking Auto, after a hand-picked 360p, until the player is back on the full quality",
    cases: ["pick-then-auto"],
    max: 10,
  },
  {
    metric: "resumeAfterLineBackS",
    kind: "fault",
    what: "seconds from the line's return until the playhead moves again",
    cases: ["line-cut"],
    max: 3,
  },

  // ------------------------------------------- which lesson, where, how
  {
    metric: "oldLessonPictureS",
    kind: "fault",
    what: "seconds the old lesson's file showed a picture under the new lesson's address",
    cases: ["lesson-change", "hover-then-click"],
    max: 1,
  },
  {
    metric: "oldLessonPictureS",
    kind: "fault",
    what: "seconds the old lesson's file showed a picture under the new lesson's address, after a click during its reload (its video is gone then: three readings at most)",
    cases: ["reload-then-change"],
    max: 0.3,
  },
  {
    metric: "startsAtS",
    kind: "fault",
    what: "playhead of the first picture: a lesson opened by a visitor without a saved place starts at its start",
    cases: [
      "cold-start",
      "lesson-change",
      "hover-then-click",
      "reload-then-change",
    ],
    max: 2,
  },
  {
    metric: "framesShownPerPlayedS",
    kind: "fault",
    what: "frames decoded and not dropped per second the playhead moved, in the last watch period: a slide show is not play",
    cases: [...NORMAL_COMPUTER, ...RELOAD_PLAYS],
    min: 20,
  },
  {
    metric: "framesPerPlayedS",
    kind: "fault",
    what: "the page's callbacks for a drawn frame per second the playhead moved; a busy page skips many of them, so this only tells a picture that stands",
    cases: [...ALL_CASES, ...RELOAD_PLAYS],
    min: 5,
  },
  {
    metric: "errorOnScreen",
    kind: "fault",
    what: "the player's error message is on screen as the case ends (1 = yes)",
    cases: [...ALL_CASES, ...RELOAD_PLAYS],
    max: 0,
  },

  // ------------------------------------------------------ the reload cases
  ...(["pageReloads", "refusedUnhealed"] as const).map((metric): Limit => ({
    metric,
    kind: "fault",
    what: `${metric}, as in every case`,
    // Where access is lost, the refusals are the case.
    cases: RELOAD_CASES.filter(
      (id) => metric === "pageReloads" || id !== "reload-access-lost",
    ),
    max: 0,
  })),
  ...(["playheadJumps", "frozenPictureS"] as const).map((metric): Limit => ({
    metric,
    kind: "fault",
    what: `${metric}, as in every case, where the lesson plays on after the reload`,
    cases: RELOAD_PLAYS,
    max: metric === "frozenPictureS" ? 2 : 0,
  })),
  {
    metric: "caseReady",
    kind: "fault",
    what: "the damaged piece was served and the player loaded the lesson again; where another lesson is clicked, the first one drew no frame between its reload and the page change; where access is lost, requests were refused (1 = yes)",
    cases: RELOAD_CASES,
    min: 1,
  },
  {
    metric: "damageReloads",
    kind: "fault",
    what: "times the player loaded the same lesson again, without a load to go back up in quality: exactly the one the damaged piece asks for",
    cases: ["reload"],
    min: 1,
    max: 1,
  },
  {
    metric: "backUpReloads",
    kind: "fault",
    what: "times the player loaded the lesson again to go back up in quality after the damaged part",
    cases: ["reload"],
    max: 1,
  },
  {
    metric: "reloadPlaceOffS",
    kind: "fault",
    what: "seconds between the place before the reload and the place play went on from",
    cases: ["reload"],
    max: 2,
  },
  {
    metric: "soundBytesAfterReload",
    kind: "fault",
    what: "bytes of sound decoded after the reload: the sound is back",
    cases: ["reload"],
    min: 1,
  },
  {
    metric: "silentReadingsAfterReload",
    kind: "fault",
    what: "readings after the reload with the sound muted or at volume zero",
    cases: ["reload"],
    max: 0,
  },
  {
    metric: "pictureBehindSoundS",
    kind: "time",
    what: "seconds the drawn picture is behind the playhead after the reload, or ahead of it when below zero (middle value): sound and picture together",
    cases: ["reload"],
    min: -0.3,
    max: 0.3,
  },
  {
    metric: "reloadBackS",
    kind: "time",
    what: "seconds from the reload of the same lesson until the playhead moves again",
    cases: ["reload"],
    max: 10,
  },
  {
    metric: "soundBytesLastSeconds",
    kind: "fault",
    what: "bytes of sound decoded in the last three seconds of the case: the sound did not stop after a moment",
    cases: RELOAD_PLAYS,
    min: 1,
  },
  {
    metric: "silentReadingsAfterChange",
    kind: "fault",
    what: "readings of the lesson clicked during the reload with the sound muted or at volume zero",
    cases: ["reload-then-change"],
    max: 0,
  },
  {
    metric: "messageAfterErrorMarkS",
    kind: "time",
    what: "seconds from the player's mark that it gives up to its error message on screen",
    cases: ["reload-error"],
    max: 2,
  },
  {
    metric: "pictureOffPlayheadS",
    kind: "fault",
    what: "once play is back after the reload: the furthest the lesson time read from a screenshot was from the playhead while it was taken, in seconds (a still picture left over the video, a picture that comes late)",
    cases: ["reload"],
    max: 1,
  },
  {
    metric: "looksWithoutPictureAfterReload",
    kind: "fault",
    what: "screenshots taken once play is back after the reload that did not show the lesson's picture (a black layer over the video, a picture that comes late)",
    cases: ["reload"],
    max: 0,
  },
  {
    metric: "stillOffPlaceS",
    kind: "fault",
    what: "while the lesson loads again: the furthest the lesson time of a picture on screen was from that of the picture before the reload, or of the place the lesson goes on at, in seconds, in the repairing reload and the one back up in quality; not measured while the reload shows no picture",
    cases: ["reload"],
    max: 1,
    optional: true,
  },
  {
    metric: "errorOnScreen",
    kind: "fault",
    what: "a fault that never heals ends with the player's error message on screen (1 = yes)",
    cases: ["reload-error"],
    min: 1,
  },
  {
    metric: "errorCoveredReadings",
    kind: "fault",
    what: "readings in which something lay over the button of the error message",
    cases: ["reload-error"],
    max: 0,
  },
  {
    metric: "pictureOverErrorS",
    kind: "fault",
    what: "seconds a screenshot showed the lesson's picture while the error message was up",
    cases: ["reload-error"],
    max: 0.5,
  },
  {
    metric: "oldPictureLooks",
    kind: "fault",
    what: "screenshots that showed the first lesson's picture a quarter of a second or more after the page became another lesson's",
    cases: ["reload-then-change", "reload-then-refused"],
    max: 0,
  },
  {
    metric: "messageOnScreen",
    kind: "fault",
    what: "a refused lesson, or access lost during the reload, ends with the page's notice or the player's error message on screen (1 = yes)",
    cases: ["reload-then-refused", "reload-access-lost"],
    min: 1,
  },
  {
    metric: "accessLostMessageS",
    kind: "time",
    what: "seconds from the lost access to the message that stays; not from a measurement, since today's player shows no lasting message at all: it is the time the reload itself may take (reloadBackS)",
    cases: ["reload-access-lost"],
    max: 10,
  },
  {
    metric: "pictureOverMessageLooks",
    kind: "fault",
    what: "screenshots that showed the lesson's picture a quarter of a second or more after the message came up",
    cases: ["reload-access-lost"],
    max: 0,
  },
  {
    metric: "longestReadingGapS",
    kind: "time",
    what: "longest time the page took no reading, in seconds",
    cases: RELOAD_CASES,
    max: 5,
  },

  // ---------------------------------------------------------------- times
  {
    metric: "pictureS",
    kind: "time",
    what: "seconds from opening the page to the first picture",
    cases: ["cold-start", "line-cut", "pause-cycles", "pick-then-auto"],
    max: 25,
  },
  {
    metric: "pictureS",
    kind: "time",
    what: "seconds from opening the page to the first picture, older laptop",
    cases: ["older-laptop"],
    max: 100,
  },
  {
    metric: "playS",
    kind: "time",
    what: "seconds from pressing Play to a moving playhead",
    cases: ["cold-start", "line-cut", "pause-cycles", "pick-then-auto"],
    max: 4,
  },
  {
    metric: "playS",
    kind: "time",
    what: "seconds from pressing Play to a moving playhead, older laptop",
    cases: ["older-laptop"],
    max: 15,
  },
  {
    metric: "changePictureS",
    kind: "time",
    what: "seconds from the click on another lesson to its picture",
    cases: ["lesson-change", "hover-then-click"],
    max: 10,
  },
  {
    metric: "changePlayS",
    kind: "time",
    what: "seconds from the click on another lesson to its moving playhead",
    cases: ["lesson-change", "hover-then-click"],
    max: 12,
  },
  {
    metric: "clockRatio",
    kind: "time",
    what: "playhead seconds per wall second of the case's last watch period: the video plays on",
    cases: NORMAL_COMPUTER.filter((id) => !SHORT_WATCH.includes(id)),
    min: 0.9,
    max: 1.1,
  },
  {
    metric: "clockRatio",
    kind: "time",
    what: "playhead seconds per wall second of a last watch period of ten seconds or less, where a second of buffering weighs more",
    cases: [...SHORT_WATCH, ...RELOAD_PLAYS],
    min: 0.8,
    max: 1.1,
  },
  {
    metric: "clockRatio",
    kind: "time",
    what: "playhead seconds per wall second of the last watch period, older laptop",
    cases: ["older-laptop"],
    min: 0.7,
    max: 1.1,
  },
  {
    metric: "longestReadingGapS",
    kind: "time",
    what: "longest time the page took no reading, in seconds: longer, and the computer was too busy to measure",
    cases: NORMAL_COMPUTER,
    max: 3,
  },
  {
    metric: "longestReadingGapS",
    kind: "time",
    what: "longest time the page took no reading, in seconds, older laptop",
    cases: ["older-laptop"],
    max: 20,
  },
  {
    metric: "longestStandS",
    kind: "time",
    what: "longest time the playhead stood although play was wanted, in seconds",
    cases: ["cold-start", "lesson-change", "hover-then-click"],
    max: 2,
  },
];

export type Outcome =
  "pass" | "fail" | "expected-fail" | "unexpected-pass" | "known-fault-absent";

export interface Check {
  metric: string;
  kind: Limit["kind"];
  what: string;
  value: number | null;
  /** "max 0", "min 0.9", ... */
  limit: string;
  outcome: Outcome;
  /** The finding that explains an expected fail or an unexpected pass. */
  finding?: string;
  note?: string;
}

export type CaseStatus = "pass" | "fail" | "expected-fail" | "unexpected-pass";

export interface Verdict {
  status: CaseStatus;
  checks: Check[];
}

function within(limit: Limit, value: number | null): boolean {
  if (value === null) return limit.optional === true;
  if (limit.max !== undefined && value > limit.max) return false;
  if (limit.min !== undefined && value < limit.min) return false;
  return true;
}

/** Holds the numbers of one case against the table. */
export function evaluate(
  caseId: CaseId,
  metrics: Metrics,
  limits: Limit[] = LIMITS,
): Verdict {
  const checks: Check[] = [];
  for (const limit of limits) {
    if (!limit.cases.includes(caseId)) continue;
    const raw = metrics[limit.metric] ?? null;
    // A number that is no number was not measured.
    const value = raw !== null && Number.isFinite(raw) ? raw : null;
    const known = limit.knownFaults?.find(
      (fault) =>
        fault.cases.includes(caseId) &&
        (fault.onlyWhen === undefined || metrics[fault.onlyWhen] === 1),
    );
    const ok = within(limit, value);
    // A known fault explains a measured number, up to its ceiling. It never
    // explains "not measured": that would cover for a case that saw nothing.
    const excused =
      known !== undefined &&
      value !== null &&
      (known.upTo === undefined || value <= known.upTo);
    let outcome: Outcome;
    if (ok) {
      outcome = !known
        ? "pass"
        : known.sometimes
          ? "known-fault-absent"
          : "unexpected-pass";
    } else {
      outcome = excused ? "expected-fail" : "fail";
    }
    checks.push({
      metric: limit.metric,
      kind: limit.kind,
      what: limit.what,
      value,
      limit: [
        limit.max !== undefined ? `max ${limit.max}` : "",
        limit.min !== undefined ? `min ${limit.min}` : "",
      ]
        .filter(Boolean)
        .join(", "),
      outcome,
      ...(known ? { finding: known.finding, note: known.note } : {}),
    });
  }
  const has = (outcome: Outcome) =>
    checks.some((check) => check.outcome === outcome);
  const status: CaseStatus = has("fail")
    ? "fail"
    : has("unexpected-pass")
      ? "unexpected-pass"
      : has("expected-fail")
        ? "expected-fail"
        : "pass";
  return { status, checks };
}

/** One line per check that is not a plain pass, for the console. */
export function describeVerdict(verdict: Verdict): string[] {
  const text = (check: Check) =>
    `${check.metric} = ${check.value ?? "not measured"} (${check.limit}): ${check.what}`;
  return verdict.checks
    .filter((check) => check.outcome !== "pass")
    .map((check) => {
      switch (check.outcome) {
        case "fail":
          return `FAIL  ${text(check)}`;
        case "expected-fail":
          return `known fault ${check.finding}: ${text(check)} [${check.note}]`;
        case "unexpected-pass":
          return `UNEXPECTED PASS  finding ${check.finding} did not show: ${text(check)}. If its fix has landed, remove the entry from limits.ts.`;
        default:
          return `known fault ${check.finding} did not show this time (it does not always): ${text(check)}`;
      }
    });
}
