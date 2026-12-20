/**
 * Learning streaks: a day counts only when the credited time reaches the
 * admin's share of the goal that was in force when the day began. A run that
 * ended yesterday still shows today; after a missed day it is 0. Changing the
 * goal mid-day does not move the day's goal, and days recorded before the
 * percentage rule keep the old rule.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import {
  earnSeconds,
  firstWatch,
  localInstant,
  readSummary,
  setGoalSettings,
} from "./setup/streak-scenario.ts";
import { createTestClock } from "./setup/test-clock.ts";

const clock = createTestClock("2026-12-01T04:00:00.000Z");
const flow = await startFlowApp({ clock });

async function learnerWithCourse(
  dailyGoalMinutes = 60,
): Promise<{ course: FlowCourse; client: FlowClient; userId: string }> {
  const course = await createCourse(flow, { pricing: "free" });
  const learner = await signedUpLearner(flow);
  const order = await enrollForFree(learner.client, course);
  assert.equal(order.status, 200, JSON.stringify(order.body));
  await setGoalSettings(learner.client, dailyGoalMinutes);
  return { course, ...learner };
}

await test("a day counts only once it reaches the admin's share of the day's goal", async () => {
  clock.set(localInstant("2026-12-01", "09:30"));
  const { course, client } = await learnerWithCourse();

  // 45 minutes of a 60-minute goal: short of the default 80% (48 minutes).
  await firstWatch(client, course, 300);
  await earnSeconds(client, course, clock, 2400);

  let summary = await readSummary(client);
  assert.equal(summary.todaySeconds, 2700);
  assert.equal(summary.todayGoalMinutes, 60);
  assert.equal(summary.streakThresholdPercent, 80);
  assert.equal(summary.todayRequiredSeconds, 2880);
  assert.equal(summary.todayQualified, false);
  assert.equal(summary.goalCompletedToday, false);
  assert.equal(summary.currentStreakDays, 0);
  assert.equal(summary.bestStreakDays, 0);
  assert.equal(summary.lastQualifiedDate, null);
  assert.equal(summary.lastActivityDate, "2026-12-01");
  assert.equal(summary.totalSeconds, 2700);
  assert.equal(summary.totalQualifiedDays, 0);

  // Three more minutes take it to 48, the 80% line.
  await earnSeconds(client, course, clock, 180);
  summary = await readSummary(client);
  assert.equal(summary.todaySeconds, 2880);
  assert.equal(summary.todayQualified, true);
  assert.equal(summary.currentStreakDays, 1);
  assert.equal(summary.currentStreakStartDate, "2026-12-01");
  assert.equal(summary.bestStreakDays, 1);
  assert.equal(summary.bestStreakStartDate, "2026-12-01");
  assert.equal(summary.bestStreakEndDate, "2026-12-01");
  assert.equal(summary.lastQualifiedDate, "2026-12-01");
  assert.equal(summary.lastActivityDate, "2026-12-01");
  assert.equal(summary.totalSeconds, 2880);
  assert.equal(summary.totalQualifiedDays, 1);
});

await test("a run that ended yesterday still shows today, and breaks after a missed day", async () => {
  clock.set(localInstant("2026-12-01", "09:30"));
  const { course, client } = await learnerWithCourse();

  await firstWatch(client, course, 300);
  await earnSeconds(client, course, clock, 2580);
  assert.equal((await readSummary(client)).currentStreakDays, 1);

  // The next morning, before learning: yesterday's run is still alive.
  clock.set(localInstant("2026-12-02", "08:00"));
  let summary = await readSummary(client);
  assert.equal(summary.todayQualified, false);
  assert.equal(summary.todaySeconds, 0);
  assert.equal(summary.currentStreakDays, 1, "the day is not over yet");
  assert.equal(summary.lastQualifiedDate, "2026-12-01");
  assert.equal(summary.lastActivityDate, "2026-12-01");
  assert.equal(summary.totalSeconds, 2880);

  // Qualifying again makes it two.
  await firstWatch(client, course, 300);
  await earnSeconds(client, course, clock, 2580);
  summary = await readSummary(client);
  assert.equal(summary.currentStreakDays, 2);
  assert.equal(summary.currentStreakStartDate, "2026-12-01");
  assert.equal(summary.bestStreakDays, 2);
  assert.equal(summary.bestStreakEndDate, "2026-12-02");
  assert.equal(summary.lastActivityDate, "2026-12-02");
  assert.equal(summary.totalSeconds, 5760);

  // A day with no learning at all breaks the run once it is over.
  clock.set(localInstant("2026-12-04", "08:00"));
  summary = await readSummary(client);
  assert.equal(summary.currentStreakDays, 0);
  assert.equal(summary.currentStreakStartDate, null);
  assert.equal(summary.bestStreakDays, 2, "the best run is remembered");
  assert.equal(summary.bestStreakStartDate, "2026-12-01");
  assert.equal(summary.bestStreakEndDate, "2026-12-02");
  assert.equal(summary.lastActivityDate, "2026-12-02");
  assert.equal(summary.totalSeconds, 5760);
  assert.equal(summary.totalQualifiedDays, 2);
});

await test("changing the goal mid-day keeps the goal the day began with", async () => {
  clock.set(localInstant("2026-12-05", "09:30"));
  const { course, client } = await learnerWithCourse(60);

  await firstWatch(client, course, 300);
  await earnSeconds(client, course, clock, 2400);
  assert.equal((await readSummary(client)).todayQualified, false);

  // Raise the goal to two hours in the middle of the same day.
  await setGoalSettings(client, 120);
  let summary = await readSummary(client);
  assert.equal(summary.dailyGoalMinutes, 120, "the new goal is in force");
  assert.equal(summary.todayGoalMinutes, 60, "but today keeps its own");
  assert.equal(summary.todayRequiredSeconds, 2880);
  assert.equal(summary.todayQualified, false);

  // The 60-minute day qualifies at 48 minutes, not at 96.
  await earnSeconds(client, course, clock, 180);
  summary = await readSummary(client);
  assert.equal(summary.todayQualified, true);
  assert.equal(summary.currentStreakDays, 1);

  // Tomorrow starts with the new goal.
  clock.set(localInstant("2026-12-06", "09:00"));
  summary = await readSummary(client);
  assert.equal(summary.todayGoalMinutes, 120);
  assert.equal(summary.todayRequiredSeconds, 5760);
  assert.equal(summary.todayQualified, false);
  assert.equal(summary.currentStreakDays, 1, "yesterday's run is still alive");
});

await test("days recorded before the percentage rule keep the old rule", async () => {
  clock.set(localInstant("2026-12-10", "09:30"));
  const learner = await signedUpLearner(flow);
  await setGoalSettings(learner.client, 60);

  // Three days written the way the old rule left them: 61 seconds counts,
  // a bare completion counts, and 30 idle seconds does not.
  await flow.database
    .insertInto("learning_daily_activity")
    .values([
      {
        user_id: learner.userId,
        activity_date: new Date("2026-12-07T00:00:00Z"),
        seconds: 30,
        completions: 0,
        goal_minutes: 60,
        qualified: false,
        qualified_at: null,
        streak_threshold_percent: null,
        qualification_rule: "legacy_v1",
      },
      {
        user_id: learner.userId,
        activity_date: new Date("2026-12-08T00:00:00Z"),
        seconds: 61,
        completions: 0,
        goal_minutes: 60,
        qualified: false,
        qualified_at: null,
        streak_threshold_percent: null,
        qualification_rule: "legacy_v1",
      },
      {
        user_id: learner.userId,
        activity_date: new Date("2026-12-09T00:00:00Z"),
        seconds: 0,
        completions: 1,
        goal_minutes: 60,
        qualified: false,
        qualified_at: null,
        streak_threshold_percent: null,
        qualification_rule: "legacy_v1",
      },
    ])
    .execute();

  const summary = await readSummary(learner.client);
  assert.equal(
    summary.currentStreakDays,
    2,
    "the 61-second and completed days",
  );
  assert.equal(summary.currentStreakStartDate, "2026-12-08");
  assert.equal(summary.bestStreakDays, 2);
  assert.equal(summary.totalQualifiedDays, 2);
  assert.equal(summary.lastQualifiedDate, "2026-12-09");
  assert.equal(summary.lastActivityDate, "2026-12-09");
  assert.equal(summary.totalSeconds, 91);
  assert.equal(summary.todayQualified, false);
  assert.equal(summary.todayRequiredSeconds, 2880);

  // A new day uses the percentage rule, whatever the old days used.
  const history = await learner.client.get<{
    days: { date: string; qualified: boolean; qualificationRule: string }[];
  }>("/v1/learning/history?from=2026-12-07&to=2026-12-09");
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.deepEqual(
    history.body.data!.days.map((day) => [day.date, day.qualified]),
    [
      ["2026-12-07", false],
      ["2026-12-08", true],
      ["2026-12-09", true],
    ],
  );
  assert.ok(
    history.body.data!.days.every(
      (day) => day.qualificationRule === "legacy_v1",
    ),
  );
});

await flow.close();
