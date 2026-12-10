import assert from "node:assert/strict";
import { test } from "node:test";

import type { GamificationPointsRules } from "@veolms/contracts";

import {
  DAILY_LEARNING_DEDUPE,
  extraStudyBlocks,
  GAMIFICATION_STREAK_MILESTONES,
  milestoneReward,
  monthEnd,
  monthStart,
  periodKey,
  periodWindow,
  previousPeriod,
  truncatedPoints,
  weekEnd,
  weekStart,
  weeklyAwardExpiry,
} from "./points-rules.ts";

function rules(
  overrides: Partial<GamificationPointsRules> = {},
): GamificationPointsRules {
  return {
    dailyQualification: { enabled: true, points: 10 },
    dailyGoalCompletion: { enabled: true, points: 15 },
    extraStudy: {
      enabled: true,
      blockMinutes: 10,
      tiers: [
        { upToExtraMinutes: 30, pointsPerBlock: 5 },
        { upToExtraMinutes: 60, pointsPerBlock: 3 },
      ],
    },
    quizParticipation: { enabled: true, points: 5 },
    quizAccuracy: { enabled: true, pointsPerCorrectAnswer: 2 },
    streakMilestones: {
      enabled: true,
      rewards: { "7": 50, "30": 200, "100": 750, "365": 3000 },
    },
    dailyPointsCap: { enabled: true, points: 100 },
    categoryCaps: [],
    leaderboard: {
      weeklyWinnerCount: 3,
      monthlyWinnerCount: 5,
      finalizeGraceHours: 24,
    },
    ...overrides,
  };
}

void test("extra study counts only time beyond the goal recorded for that day", () => {
  // 75 minutes against a 60-minute goal: 15 extra minutes, one 10-minute
  // block, still in the first tier.
  const blocks = extraStudyBlocks({
    seconds: 75 * 60,
    goalMinutes: 60,
    rules: rules(),
  });
  assert.deepEqual(blocks, [
    { blockIndex: 1, points: 5, thresholdSeconds: 70 * 60 },
  ]);

  // A goal changed later must not rewrite the day: 75 minutes against the
  // new 30-minute goal would otherwise invent four blocks.
  const changedGoal = extraStudyBlocks({
    seconds: 75 * 60,
    goalMinutes: 30,
    rules: rules(),
  });
  assert.deepEqual(
    changedGoal.map((block) => block.blockIndex),
    [1, 2, 3, 4],
  );
});

void test("extra study walks tiers in order and stops at the last tier", () => {
  // 155 minutes against 60: 95 extra, blocks 1-6 inside the two tiers.
  const blocks = extraStudyBlocks({
    seconds: 155 * 60,
    goalMinutes: 60,
    rules: rules(),
  });

  assert.deepEqual(
    blocks.map((block) => [block.blockIndex, block.points]),
    [
      [1, 5],
      [2, 5],
      [3, 5],
      [4, 3],
      [5, 3],
      [6, 3],
    ],
  );

  // 65 extra minutes is past the last tier's 60-minute edge: the seventh
  // block has no tier and is not invented.
  const pastLastTier = extraStudyBlocks({
    seconds: 125 * 60,
    goalMinutes: 60,
    rules: rules(),
  });
  assert.equal(pastLastTier.length, 6);
});

void test("extra study is off when the day has no goal or the rule is disabled", () => {
  assert.deepEqual(
    extraStudyBlocks({ seconds: 120 * 60, goalMinutes: null, rules: rules() }),
    [],
  );
  assert.deepEqual(
    extraStudyBlocks({
      seconds: 120 * 60,
      goalMinutes: 60,
      rules: rules({
        extraStudy: {
          enabled: false,
          blockMinutes: 10,
          tiers: [{ upToExtraMinutes: 30, pointsPerBlock: 5 }],
        },
      }),
    }),
    [],
  );
});

void test("the daily cap and category caps leave only the remaining headroom", () => {
  assert.equal(truncatedPoints(40, 25, 1000), 25);
  assert.equal(truncatedPoints(40, 1000, 12), 12);
  assert.equal(truncatedPoints(40, 25, 12), 12);
  assert.equal(truncatedPoints(40, 0, 1000), 0);
  assert.equal(truncatedPoints(40, -5, 1000), 0);
});

void test("streak milestones use exactly the announced ladder", () => {
  assert.deepEqual([...GAMIFICATION_STREAK_MILESTONES], [7, 30, 100, 365]);
  assert.equal(milestoneReward(rules(), 30), 200);
  assert.equal(milestoneReward(rules(), 12), 0);
  assert.equal(
    milestoneReward(
      rules({
        streakMilestones: {
          enabled: false,
          rewards: { "7": 50, "30": 200, "100": 750, "365": 3000 },
        },
      }),
      30,
    ),
    0,
  );
});

void test("week and month labels are calendar boundaries in UTC", () => {
  // 2026-12-10 is a Thursday.
  assert.equal(weekStart("2026-12-10"), "2026-12-07");
  assert.equal(weekEnd("2026-12-10"), "2026-12-13");
  assert.equal(monthStart("2026-12-10"), "2026-12-01");
  assert.equal(monthEnd("2026-12-10"), "2026-12-31");

  // A Sunday belongs to the week that started the previous Monday.
  assert.equal(weekStart("2026-12-13"), "2026-12-07");
  assert.equal(weekStart("2026-12-14"), "2026-12-14");

  assert.deepEqual(periodWindow("weekly", "2026-12-10"), {
    start: "2026-12-07",
    end: "2026-12-13",
  });
  assert.deepEqual(periodWindow("monthly", "2026-12-10"), {
    start: "2026-12-01",
    end: "2026-12-31",
  });
  assert.deepEqual(periodWindow("all_time", "2026-12-10"), {
    start: null,
    end: null,
  });

  assert.equal(periodKey("weekly", "2026-12-10"), "2026-12-07");
  assert.equal(periodKey("monthly", "2026-12-10"), "2026-12-01");
  assert.equal(periodKey("all_time", "2026-12-10"), "all");
});

void test("the previous period waits for its grace window before finalizing", () => {
  const beforeGrace = previousPeriod("week", "2026-12-14", 24);
  assert.ok(beforeGrace);
  assert.equal(beforeGrace.start, "2026-12-07");
  assert.equal(beforeGrace.end, "2026-12-13");
  // The last learner's local day can still be open when the UTC week has
  // begun: a UTC+14 learner's Sunday ends at 14:00Z.
  assert.equal(
    beforeGrace.graceEndsAt.toISOString(),
    "2026-12-15T14:00:00.000Z",
  );

  const month = previousPeriod("month", "2027-01-05", 0);
  assert.ok(month);
  assert.equal(month.start, "2026-12-01");
  assert.equal(month.end, "2026-12-31");
  assert.equal(month.graceEndsAt.toISOString(), "2027-01-01T14:00:00.000Z");
});

void test("a weekly badge lasts its award week and expires the week after", () => {
  // The week of 7 December is rewarded during the week of 14 December; the
  // badge expires when the week of 21 December begins, never on award.
  assert.equal(
    weeklyAwardExpiry(
      "2026-12-07",
      new Date("2026-12-14T12:00:00Z"),
    ).toISOString(),
    "2026-12-21T00:00:00.000Z",
  );
});

void test("a weekly badge awarded after its natural expiry gets a full week from the award", () => {
  // A late award (a slow worker, a long grace window) is not born expired.
  const expiry = weeklyAwardExpiry(
    "2026-12-07",
    new Date("2026-12-25T12:00:00Z"),
  );
  assert.equal(expiry.toISOString(), "2027-01-01T12:00:00.000Z");
});

void test("dedupe keys name the event, never the rule version", () => {
  // Changing the rules must not let the same event be awarded again.
  assert.equal(
    DAILY_LEARNING_DEDUPE.qualification("user-1", "2026-12-10"),
    "points:daily_qualification:user-1:2026-12-10",
  );
  assert.equal(
    DAILY_LEARNING_DEDUPE.extraStudy("user-1", "2026-12-10", 2),
    "points:extra_study:user-1:2026-12-10:2",
  );
  assert.equal(
    DAILY_LEARNING_DEDUPE.quizParticipation("user-1", "assignment-1"),
    "points:quiz_participation:user-1:assignment-1",
  );
  assert.equal(
    DAILY_LEARNING_DEDUPE.quizAccuracy("user-1", "assignment-1", "question-1"),
    "points:quiz_accuracy:user-1:assignment-1:question-1",
  );
  assert.equal(
    DAILY_LEARNING_DEDUPE.streak("user-1", 7),
    "points:streak:user-1:7",
  );
  assert.notEqual(
    DAILY_LEARNING_DEDUPE.extraStudy("user-1", "2026-12-10", 1),
    DAILY_LEARNING_DEDUPE.extraStudy("user-1", "2026-12-10", 2),
  );
});
