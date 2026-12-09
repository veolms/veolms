/**
 * The admin's streak threshold: a change applies from the learner's next local
 * day, never to a day already in progress, and it never rewrites a day that
 * was judged under the old value. Only staff may set it, and only 1-100.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  earnSeconds,
  firstWatch,
  localInstant,
  readSummary,
  setGoalSettings,
} from "./setup/streak-scenario.ts";
import { createTestClock } from "./setup/test-clock.ts";

const clock = createTestClock("2026-12-12T04:00:00.000Z");
const flow = await startFlowApp({ clock });
const admin = await signedInAdmin(flow);

async function learnerWithCourse() {
  const course = await createCourse(flow, { pricing: "free" });
  const learner = await signedUpLearner(flow);
  const order = await enrollForFree(learner.client, course);
  assert.equal(order.status, 200, JSON.stringify(order.body));
  await setGoalSettings(learner.client, 60);
  return { course, ...learner };
}

await test("a new threshold applies from the learner's next local day", async () => {
  clock.set(localInstant("2026-12-12", "09:30"));
  const { course, client } = await learnerWithCourse();

  // 36 minutes: 60% of the 60-minute goal, short of the default 80%.
  await firstWatch(client, course, 300);
  await earnSeconds(client, course, clock, 1860);
  let summary = await readSummary(client);
  assert.equal(summary.streakThresholdPercent, 80);
  assert.equal(summary.todayRequiredSeconds, 2880);
  assert.equal(summary.todayQualified, false);

  // The admin lowers the threshold to 50% in the middle of the day.
  const patched = await admin.patch("/v1/platform/settings", {
    learning: { streakThresholdPercent: 50 },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));

  // Today keeps the value it began with, so 60% is still short.
  summary = await readSummary(client);
  assert.equal(summary.streakThresholdPercent, 80);
  assert.equal(summary.todayRequiredSeconds, 2880);
  assert.equal(summary.todayQualified, false);

  // The day's record is frozen too, not re-judged by 50%.
  const history = await client.get<{
    days: {
      date: string;
      qualified: boolean;
      requiredSeconds: number | null;
      thresholdPercent: number | null;
      qualificationRule: string;
    }[];
  }>("/v1/learning/history?from=2026-12-12&to=2026-12-12");
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.equal(history.body.data!.days.length, 1);
  const day = history.body.data!.days[0]!;
  assert.equal(day.date, "2026-12-12");
  assert.equal(day.qualified, false);
  assert.equal(day.requiredSeconds, 2880);
  assert.equal(day.thresholdPercent, 80);
  assert.equal(day.qualificationRule, "percentage_v1");

  // The next local day starts at 50%: 30 minutes of the hour.
  clock.set(localInstant("2026-12-13", "09:00"));
  summary = await readSummary(client);
  assert.equal(summary.streakThresholdPercent, 50);
  assert.equal(summary.todayRequiredSeconds, 1800);
  assert.equal(summary.todayQualified, false);

  await firstWatch(client, course, 300);
  await earnSeconds(client, course, clock, 1500);
  summary = await readSummary(client);
  assert.equal(summary.todaySeconds, 1800);
  assert.equal(summary.todayQualified, true);
  assert.equal(summary.currentStreakDays, 1);

  // Leave the shared academy on the default for the next file.
  const restored = await admin.patch("/v1/platform/settings", {
    learning: { streakThresholdPercent: 80 },
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
});

await test("the threshold is a whole number from 1 to 100, and only staff may set it", async () => {
  const tooLow = await admin.patch("/v1/platform/settings", {
    learning: { streakThresholdPercent: 0 },
  });
  assert.equal(tooLow.status, 400);

  const tooHigh = await admin.patch("/v1/platform/settings", {
    learning: { streakThresholdPercent: 101 },
  });
  assert.equal(tooHigh.status, 400);

  const fractional = await admin.patch("/v1/platform/settings", {
    learning: { streakThresholdPercent: 55.5 },
  });
  assert.equal(fractional.status, 400);

  const learner = await signedUpLearner(flow);
  const refused = await learner.client.patch("/v1/platform/settings", {
    learning: { streakThresholdPercent: 50 },
  });
  assert.equal(refused.status, 403);

  // The refusals left the saved value alone.
  const saved = await admin.get<{
    settings: { learning: { streakThresholdPercent: number } };
  }>("/v1/platform/settings");
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data!.settings.learning.streakThresholdPercent, 80);

  // Leave the shared academy on the default for the next file.
  const reset = await admin.patch("/v1/platform/settings", {
    learning: { streakThresholdPercent: 80 },
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
});

await flow.close();
