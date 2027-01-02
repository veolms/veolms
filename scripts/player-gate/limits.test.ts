import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ALL_CASES,
  EVERY_CASE,
  LIMITS,
  describeVerdict,
  evaluate,
  type Limit,
} from "../../apps/web/tests/player-gate/support/limits.ts";
import type { Metrics } from "../../apps/web/tests/player-gate/support/types.ts";

const table: Limit[] = [
  {
    metric: "pageReloads",
    kind: "fault",
    what: "page reloads",
    cases: ["cold-start", "older-laptop"],
    max: 0,
    knownFaults: [
      {
        finding: "3.7",
        cases: ["older-laptop"],
        note: "slow starts are reloaded",
        sometimes: true,
      },
    ],
  },
  {
    metric: "lessonReloads",
    kind: "fault",
    what: "lesson reloads",
    cases: ["cold-start", "older-laptop"],
    max: 0,
    knownFaults: [
      { finding: "3.2", cases: ["older-laptop"], note: "AV1 then H.264" },
    ],
  },
  {
    metric: "clockRatio",
    kind: "time",
    what: "clock",
    cases: ["cold-start"],
    min: 0.9,
  },
  {
    metric: "extra",
    kind: "time",
    what: "a number not every run has",
    cases: ["cold-start"],
    max: 5,
    optional: true,
  },
];

describe("holding a case against the limits", () => {
  it("passes a clean case", () => {
    const verdict = evaluate(
      "cold-start",
      { pageReloads: 0, lessonReloads: 0, clockRatio: 0.99 },
      table,
    );
    assert.equal(verdict.status, "pass");
    assert.deepEqual(describeVerdict(verdict), []);
  });

  it("fails on a fault and on a time out of its limit", () => {
    assert.equal(
      evaluate(
        "cold-start",
        { pageReloads: 1, lessonReloads: 0, clockRatio: 0.99 },
        table,
      ).status,
      "fail",
    );
    assert.equal(
      evaluate(
        "cold-start",
        { pageReloads: 0, lessonReloads: 0, clockRatio: 0.5 },
        table,
      ).status,
      "fail",
    );
  });

  it("fails when a number was not measured, unless the limit is optional", () => {
    const verdict = evaluate(
      "cold-start",
      { pageReloads: 0, lessonReloads: 0, clockRatio: null },
      table,
    );
    assert.equal(verdict.status, "fail");
    assert.equal(
      verdict.checks.find((check) => check.metric === "extra")?.outcome,
      "pass",
    );
    assert.match(describeVerdict(verdict).join("\n"), /not measured/u);
  });

  it("only applies the limits of the case", () => {
    const verdict = evaluate(
      "older-laptop",
      { pageReloads: 0, lessonReloads: 1 },
      table,
    );
    assert.deepEqual(
      verdict.checks.map((check) => check.metric),
      ["pageReloads", "lessonReloads"],
    );
  });

  it("keeps a case green while its known fault shows, and names the finding", () => {
    const verdict = evaluate(
      "older-laptop",
      { pageReloads: 1, lessonReloads: 1 },
      table,
    );
    assert.equal(verdict.status, "expected-fail");
    assert.deepEqual(
      verdict.checks.map((check) => [check.outcome, check.finding]),
      [
        ["expected-fail", "3.7"],
        ["expected-fail", "3.2"],
      ],
    );
  });

  it("does not let a known fault of one case excuse another case", () => {
    const verdict = evaluate(
      "cold-start",
      { pageReloads: 0, lessonReloads: 1, clockRatio: 1 },
      table,
    );
    assert.equal(verdict.status, "fail");
  });

  it("reports loudly when a known fault no longer shows", () => {
    const verdict = evaluate(
      "older-laptop",
      { pageReloads: 1, lessonReloads: 0 },
      table,
    );
    assert.equal(verdict.status, "unexpected-pass");
    const text = describeVerdict(verdict).join("\n");
    assert.match(text, /UNEXPECTED PASS/u);
    assert.match(text, /finding 3\.2/u);
  });

  it("does not report a fault that only shows sometimes as an unexpected pass", () => {
    const verdict = evaluate(
      "older-laptop",
      { pageReloads: 0, lessonReloads: 1 },
      table,
    );
    assert.equal(verdict.status, "expected-fail");
    assert.equal(verdict.checks[0]?.outcome, "known-fault-absent");
  });

  it("lets a real failure win over everything else", () => {
    const withHard: Limit[] = [
      ...table,
      {
        metric: "playheadJumps",
        kind: "fault",
        what: "jumps",
        cases: ["older-laptop"],
        max: 0,
      },
    ];
    const verdict = evaluate(
      "older-laptop",
      { pageReloads: 1, lessonReloads: 0, playheadJumps: 2 },
      withHard,
    );
    assert.equal(verdict.status, "fail");
  });
});

describe("what a known fault may excuse", () => {
  const limits: Limit[] = [
    {
      metric: "blackS",
      kind: "fault",
      what: "black",
      cases: ["cold-start"],
      max: 0,
      knownFaults: [
        {
          finding: "3.3",
          cases: ["cold-start"],
          note: "a moment of black",
          sometimes: true,
          upTo: 1.5,
        },
      ],
    },
    {
      metric: "backS",
      kind: "fault",
      what: "back to full",
      cases: ["cold-start"],
      max: 10,
      knownFaults: [
        {
          finding: "3.29",
          cases: ["cold-start"],
          note: "AV1 only",
          onlyWhen: "playsAv1",
        },
      ],
    },
  ];
  const outcome = (metrics: Record<string, number | null>, metric: string) =>
    evaluate("cold-start", metrics, limits).checks.find(
      (check) => check.metric === metric,
    )?.outcome;

  it("excuses the fault as it is known, not any amount of it", () => {
    assert.equal(outcome({ blackS: 1.2 }, "blackS"), "expected-fail");
    // A player that died and stayed black is not "a moment of black".
    assert.equal(outcome({ blackS: 34.4 }, "blackS"), "fail");
  });

  it("never excuses a number that was not measured", () => {
    assert.equal(outcome({ blackS: null }, "blackS"), "fail");
    assert.equal(outcome({}, "blackS"), "fail");
    assert.equal(outcome({ backS: null, playsAv1: 1 }, "backS"), "fail");
  });

  it("takes a number that is no number as not measured", () => {
    assert.equal(outcome({ blackS: Number.NaN }, "blackS"), "fail");
    assert.equal(
      evaluate("cold-start", { clockRatio: Number.NaN }, table).status,
      "fail",
    );
  });

  it("applies a fault of one codec only when that codec played", () => {
    assert.equal(outcome({ backS: 45, playsAv1: 1 }, "backS"), "expected-fail");
    assert.equal(outcome({ backS: 45, playsAv1: 0 }, "backS"), "fail");
    assert.equal(outcome({ backS: 3, playsAv1: 0 }, "backS"), "pass");
    assert.equal(
      outcome({ backS: 3, playsAv1: 1 }, "backS"),
      "unexpected-pass",
    );
  });
});

describe("the limits table", () => {
  /** The numbers of `caseId` that fail outright with the real table. */
  const failing = (caseId: (typeof ALL_CASES)[number], metrics: Metrics) =>
    evaluate(caseId, metrics)
      .checks.filter((check) => check.outcome === "fail")
      .map((check) => check.metric);

  it("excuses nothing that was repaired since the audit", () => {
    for (const [caseId, metric, value] of [
      ["cold-start", "blackNoLoaderOverS", 0.1],
      ["cold-start", "blackAfterLoaderS", 0.9],
      ["older-laptop", "pageReloads", 1],
      ["line-cut", "resumeAfterLineBackS", 8.7],
    ] as const) {
      assert.ok(failing(caseId, { [metric]: value }).includes(metric), metric);
    }
    assert.ok(
      failing("pick-then-auto", { autoBackToFullS: 45, playsAv1: 1 }).includes(
        "autoBackToFullS",
      ),
    );
  });

  it("asks of every case that the video plays on to its end, with a moving picture", () => {
    // Review scenarios 12, 13, 14 and 4: a video that stood for good after
    // the quality pick, after the third Play, or on the older laptop, and a
    // picture that froze under running sound.
    for (const id of ALL_CASES) {
      assert.ok(failing(id, { clockRatio: 0.03 }).includes("clockRatio"), id);
      assert.ok(failing(id, {}).includes("clockRatio"), id);
      assert.ok(!failing(id, { clockRatio: 0.97 }).includes("clockRatio"), id);
      assert.ok(
        failing(id, { frozenPictureS: 35 }).includes("frozenPictureS"),
        id,
      );
      assert.ok(
        !failing(id, { frozenPictureS: 0.3 }).includes("frozenPictureS"),
        id,
      );
    }
  });

  it("asks the older laptop to play H.264 from the start", () => {
    // Software AV1 on a fast computer plays without a reload: only the
    // codec shows that the older laptop was given the wrong one.
    assert.ok(
      failing("older-laptop", { notH264Readings: 4 }).includes(
        "notH264Readings",
      ),
    );
    assert.ok(
      failing("older-laptop", { notH264Readings: null }).includes(
        "notH264Readings",
      ),
    );
    assert.ok(
      !failing("older-laptop", { notH264Readings: 0 }).includes(
        "notH264Readings",
      ),
    );
  });

  it("allows the one reload the player makes by design when the line returns", () => {
    assert.ok(
      !failing("line-cut", { lessonReloads: 1 }).includes("lessonReloads"),
    );
    assert.ok(
      failing("line-cut", { lessonReloads: 2 }).includes("lessonReloads"),
    );
    assert.ok(
      failing("cold-start", { lessonReloads: 1 }).includes("lessonReloads"),
    );
  });

  it("does not take a run with long times without readings for a measurement", () => {
    for (const id of ALL_CASES) {
      assert.ok(
        failing(id, { longestReadingGapS: 60 }).includes("longestReadingGapS"),
        id,
      );
      assert.ok(
        !failing(id, { longestReadingGapS: 0.4 }).includes(
          "longestReadingGapS",
        ),
        id,
      );
    }
  });

  it("asks the lesson changes too whether they reached their state", () => {
    for (const id of ["lesson-change", "hover-then-click"] as const) {
      assert.ok(failing(id, { caseReady: 0 }).includes("caseReady"), id);
      assert.ok(failing(id, {}).includes("caseReady"), id);
    }
  });

  it("is hard on the findings that are fixed: 3.2, 3.27 and 8.1", () => {
    assert.ok(
      failing("older-laptop", { lessonReloads: 1 }).includes("lessonReloads"),
    );
    assert.ok(
      failing("pause-cycles", { qualityStepsDown: 1 }).includes(
        "qualityStepsDown",
      ),
    );
    assert.ok(
      failing("pause-cycles", { heightLostAfterCycles: 360 }).includes(
        "heightLostAfterCycles",
      ),
    );
    assert.ok(
      failing("cold-start", { playerLibraryPatched: 0 }).includes(
        "playerLibraryPatched",
      ),
    );
    assert.ok(
      failing("hls-pick-360", { playheadJumps: 1 }).includes("playheadJumps"),
    );
    assert.deepEqual(
      LIMITS.flatMap((limit) => limit.knownFaults ?? []),
      [],
    );
  });

  it("allows a moment of buffering in the two short watch periods", () => {
    // 1.2 s of buffering in a 10 s period is no fault of the player.
    for (const id of ["line-cut", "pause-cycles"] as const) {
      assert.ok(!failing(id, { clockRatio: 0.85 }).includes("clockRatio"), id);
      assert.ok(failing(id, { clockRatio: 0.7 }).includes("clockRatio"), id);
    }
    assert.ok(
      failing("cold-start", { clockRatio: 0.85 }).includes("clockRatio"),
    );
  });

  it("does not let the old lesson's picture stay, or a lesson start elsewhere than at its start", () => {
    for (const id of ["lesson-change", "hover-then-click"] as const) {
      assert.ok(
        failing(id, { oldLessonPictureS: 9 }).includes("oldLessonPictureS"),
        id,
      );
      assert.ok(
        failing(id, { oldLessonPictureS: null }).includes("oldLessonPictureS"),
        id,
      );
      assert.ok(
        !failing(id, { oldLessonPictureS: 0.2 }).includes("oldLessonPictureS"),
        id,
      );
      assert.ok(failing(id, { startsAtS: 140 }).includes("startsAtS"), id);
    }
    assert.ok(failing("cold-start", { startsAtS: 300 }).includes("startsAtS"));
    assert.ok(!failing("cold-start", { startsAtS: 0.4 }).includes("startsAtS"));
  });

  it("does not take a slide show or a lesson played in skips for play", () => {
    for (const id of ALL_CASES) {
      assert.ok(
        failing(id, { framesPerPlayedS: 3 }).includes("framesPerPlayedS"),
        id,
      );
      assert.ok(
        !failing(id, { framesPerPlayedS: 29 }).includes("framesPerPlayedS"),
        id,
      );
      assert.ok(failing(id, { clockRatio: 2 }).includes("clockRatio"), id);
    }
  });

  it("does not fail a video that showed its frames on a page too busy to count them", () => {
    const busy = { framesPerPlayedS: 11.9, framesShownPerPlayedS: 29.8 };
    for (const id of ["cold-start", "reload", "reload-then-change"] as const) {
      const red = failing(id, busy);
      assert.ok(!red.includes("framesPerPlayedS"), id);
      assert.ok(!red.includes("framesShownPerPlayedS"), id);
      assert.ok(
        failing(id, { framesShownPerPlayedS: 9 }).includes(
          "framesShownPerPlayedS",
        ),
        id,
      );
      assert.ok(failing(id, {}).includes("framesShownPerPlayedS"), id);
    }
  });

  it("asks one reload of the same lesson of the reload case, at the same place, with sound and picture", () => {
    const red = (metrics: Metrics) => failing("reload", metrics);
    assert.ok(red({ damageReloads: 0 }).includes("damageReloads"));
    assert.ok(red({ damageReloads: 2 }).includes("damageReloads"));
    assert.ok(!red({ damageReloads: 1 }).includes("damageReloads"));
    // One more load is by design: back up in quality after the damaged part.
    assert.ok(!red({ backUpReloads: 1 }).includes("backUpReloads"));
    assert.ok(red({ backUpReloads: 2 }).includes("backUpReloads"));
    assert.ok(red({ reloadPlaceOffS: 20 }).includes("reloadPlaceOffS"));
    assert.ok(red({ reloadPlaceOffS: null }).includes("reloadPlaceOffS"));
    assert.ok(
      red({ soundBytesAfterReload: 0 }).includes("soundBytesAfterReload"),
    );
    assert.ok(
      red({ silentReadingsAfterReload: 12 }).includes(
        "silentReadingsAfterReload",
      ),
    );
    assert.ok(red({ pictureBehindSoundS: 2 }).includes("pictureBehindSoundS"));
    assert.ok(red({ clockRatio: 0.1 }).includes("clockRatio"));
    assert.ok(red({ framesPerPlayedS: 0 }).includes("framesPerPlayedS"));
    assert.ok(red({ errorOnScreen: 1 }).includes("errorOnScreen"));
    assert.ok(red({ playheadJumps: 1 }).includes("playheadJumps"));
    // The screen itself: a still left over the video, a black layer.
    assert.ok(red({ pictureOffPlayheadS: 3 }).includes("pictureOffPlayheadS"));
    assert.ok(red({}).includes("pictureOffPlayheadS"));
    assert.ok(
      !red({ pictureOffPlayheadS: 0.4 }).includes("pictureOffPlayheadS"),
    );
    assert.ok(
      red({ looksWithoutPictureAfterReload: 2 }).includes(
        "looksWithoutPictureAfterReload",
      ),
    );
    assert.ok(red({ stillOffPlaceS: 2.5 }).includes("stillOffPlaceS"));
    // A reload that shows no picture has no still to hold to its place.
    assert.ok(!red({ stillOffPlaceS: null }).includes("stillOffPlaceS"));
    // Today's black time is the baseline: reported, no limit yet.
    const checked = evaluate("reload", { reloadNoPictureS: 30 }).checks.map(
      (c) => c.metric,
    );
    assert.ok(!checked.includes("reloadNoPictureS"));
    assert.ok(!checked.includes("blackNoLoaderOverS"));
  });

  it("holds the reload to a time, and its sound to the picture and to the end", () => {
    const red = (metrics: Metrics) => failing("reload", metrics);
    assert.ok(red({ reloadBackS: 25 }).includes("reloadBackS"));
    assert.ok(red({}).includes("reloadBackS"));
    assert.ok(!red({ reloadBackS: 3.6 }).includes("reloadBackS"));
    // The picture ahead of the sound is as wrong as behind it.
    assert.ok(red({ pictureBehindSoundS: -5 }).includes("pictureBehindSoundS"));
    assert.ok(
      red({ pictureBehindSoundS: 0.9 }).includes("pictureBehindSoundS"),
    );
    assert.ok(
      !red({ pictureBehindSoundS: 0.04 }).includes("pictureBehindSoundS"),
    );
    for (const id of ["reload", "reload-then-change"] as const) {
      assert.ok(
        failing(id, { soundBytesLastSeconds: 0 }).includes(
          "soundBytesLastSeconds",
        ),
        id,
      );
      assert.ok(failing(id, {}).includes("soundBytesLastSeconds"), id);
      assert.ok(
        !failing(id, { soundBytesLastSeconds: 6_000 }).includes(
          "soundBytesLastSeconds",
        ),
        id,
      );
    }
  });

  it("holds the lesson clicked during a reload to its start, its own picture and its sound", () => {
    const red = (metrics: Metrics) => failing("reload-then-change", metrics);
    assert.ok(red({ startsAtS: 61 }).includes("startsAtS"));
    assert.ok(!red({ startsAtS: 0.01 }).includes("startsAtS"));
    assert.ok(red({ oldLessonPictureS: 0.9 }).includes("oldLessonPictureS"));
    assert.ok(red({ oldLessonPictureS: null }).includes("oldLessonPictureS"));
    assert.ok(!red({ oldLessonPictureS: 0.2 }).includes("oldLessonPictureS"));
    assert.ok(
      red({ silentReadingsAfterChange: 40 }).includes(
        "silentReadingsAfterChange",
      ),
    );
    assert.ok(red({}).includes("silentReadingsAfterChange"));
  });

  it("asks the fault that never heals for a visible error message", () => {
    const red = (metrics: Metrics) => failing("reload-error", metrics);
    assert.ok(
      red({ messageAfterErrorMarkS: 25 }).includes("messageAfterErrorMarkS"),
    );
    assert.ok(red({}).includes("messageAfterErrorMarkS"));
    assert.ok(
      !red({ messageAfterErrorMarkS: 0.4 }).includes("messageAfterErrorMarkS"),
    );
    assert.ok(red({ errorOnScreen: 0 }).includes("errorOnScreen"));
    assert.ok(
      red({ errorCoveredReadings: 5 }).includes("errorCoveredReadings"),
    );
    assert.ok(red({ pictureOverErrorS: 4 }).includes("pictureOverErrorS"));
    assert.ok(
      !red({ errorOnScreen: 1, errorCoveredReadings: 0 }).some((m) =>
        m.startsWith("error"),
      ),
    );
  });

  it("never lets the first lesson's picture lie over another lesson after a reload", () => {
    for (const id of ["reload-then-change", "reload-then-refused"] as const) {
      // One screenshot is one too many.
      assert.ok(
        failing(id, { oldPictureLooks: 1 }).includes("oldPictureLooks"),
        id,
      );
      assert.ok(
        failing(id, { oldPictureLooks: null }).includes("oldPictureLooks"),
        id,
      );
      assert.ok(
        !failing(id, { oldPictureLooks: 0 }).includes("oldPictureLooks"),
        id,
      );
      assert.ok(failing(id, { caseReady: 0 }).includes("caseReady"), id);
    }
    // A refused lesson has to say so: a blank player is no answer.
    const refused = (metrics: Metrics) =>
      failing("reload-then-refused", metrics);
    assert.ok(refused({ messageOnScreen: 0 }).includes("messageOnScreen"));
    assert.ok(refused({}).includes("messageOnScreen"));
    assert.ok(!refused({ messageOnScreen: 1 }).includes("messageOnScreen"));
  });

  it("asks a lost access for a message, with no picture of the lesson beside it", () => {
    const red = (metrics: Metrics) => failing("reload-access-lost", metrics);
    assert.ok(red({ messageOnScreen: 0 }).includes("messageOnScreen"));
    assert.ok(red({}).includes("messageOnScreen"));
    // Held back behind a still picture, or never shown.
    assert.ok(red({ accessLostMessageS: 60 }).includes("accessLostMessageS"));
    assert.ok(red({}).includes("accessLostMessageS"));
    assert.ok(!red({ accessLostMessageS: 2 }).includes("accessLostMessageS"));
    assert.ok(
      red({ pictureOverMessageLooks: 1 }).includes("pictureOverMessageLooks"),
    );
    assert.ok(red({}).includes("pictureOverMessageLooks"));
    assert.ok(red({ caseReady: 0 }).includes("caseReady"));
    const fine = red({
      messageOnScreen: 1,
      pictureOverMessageLooks: 0,
      caseReady: 1,
      // The refusals are the case.
      refusedUnhealed: 12,
    });
    for (const metric of [
      "messageOnScreen",
      "pictureOverMessageLooks",
      "caseReady",
      "refusedUnhealed",
    ]) {
      assert.ok(!fine.includes(metric), metric);
    }
  });

  it("names only known cases, and gives every limit a bound", () => {
    for (const limit of LIMITS) {
      assert.ok(limit.cases.length > 0, limit.metric);
      for (const id of limit.cases) assert.ok(EVERY_CASE.includes(id), id);
      assert.ok(
        limit.max !== undefined || limit.min !== undefined,
        `${limit.metric} has no bound`,
      );
      for (const fault of limit.knownFaults ?? []) {
        assert.match(fault.finding, /^[\dA-Z][\w.-]*$/u);
        for (const id of fault.cases) {
          assert.ok(
            limit.cases.includes(id),
            `${limit.metric}: known fault for ${id}, which the limit does not cover`,
          );
        }
      }
    }
  });

  it("has no two limits for one number in one case", () => {
    const seen = new Set<string>();
    for (const limit of LIMITS) {
      for (const id of limit.cases) {
        const key = `${id}:${limit.metric}`;
        assert.ok(!seen.has(key), key);
        seen.add(key);
      }
    }
  });

  it("holds the four faults that must never happen in every case", () => {
    for (const metric of [
      "pageReloads",
      "refusedUnhealed",
      "blackNoLoaderOverS",
      "playheadJumps",
    ]) {
      const limit = LIMITS.find((candidate) => candidate.metric === metric);
      assert.deepEqual(limit?.cases, ALL_CASES, metric);
      assert.equal(limit?.max, 0, metric);
      assert.equal(limit?.kind, "fault", metric);
    }
  });
});
