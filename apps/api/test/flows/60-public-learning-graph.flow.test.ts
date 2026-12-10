/**
 * A member's public learning showcase: anyone can read a year of their
 * learning and their all-time streaks, whether or not the member has turned
 * community progress sharing on. The public profile is a showcase of its
 * own; sharing only affects the Progress page's community list.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import type { FlowApp } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  earnSeconds,
  firstWatch,
  localInstant,
  setGoalSettings,
} from "./setup/streak-scenario.ts";
import { createTestClock } from "./setup/test-clock.ts";

interface PublicGraph {
  today: string;
  goalMinutes: number;
  currentStreakDays: number;
  bestStreakDays: number;
  days: {
    date: string;
    seconds: number;
    completions: number;
    goalMinutes: number;
    qualified: boolean;
  }[];
}

async function readPublicGraph(flow: FlowApp, username: string) {
  const visitor = flow.visitor();
  return await visitor.get<PublicGraph>(`/v1/learning/public/${username}`);
}

const clock = createTestClock("2026-12-01T04:00:00.000Z");
const flow = await startFlowApp({ clock });

await test("the public profile shows the year of days and the all-time streaks", async () => {
  clock.set(localInstant("2026-12-01", "09:30"));
  const course = await createCourse(flow, { pricing: "free" });
  const learner = await signedUpLearner(flow);
  const order = await enrollForFree(learner.client, course);
  assert.equal(order.status, 200, JSON.stringify(order.body));
  await setGoalSettings(learner.client, 60);
  await firstWatch(learner.client, course, 300);
  await earnSeconds(learner.client, course, clock, 2580);

  // Sharing is still off, but the public profile is a showcase of its own.
  const response = await readPublicGraph(flow, learner.learner.username);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const graph = response.body.data!;
  assert.equal(graph.today, "2026-12-01");
  assert.equal(graph.goalMinutes, 60);
  assert.equal(graph.currentStreakDays, 1);
  assert.equal(graph.bestStreakDays, 1);
  assert.deepEqual(
    graph.days.map((day) => [day.date, day.seconds, day.qualified]),
    [["2026-12-01", 2880, true]],
  );

  // Turning community sharing on does not change the public answer.
  const sharing = await learner.client.put("/v1/learning/progress-sharing", {
    shared: true,
  });
  assert.equal(sharing.status, 200, JSON.stringify(sharing.body));
  const shared = await readPublicGraph(flow, learner.learner.username);
  assert.equal(shared.status, 200, JSON.stringify(shared.body));
  assert.deepEqual(shared.body.data, graph);

  // The next day, before learning, yesterday's run is still current.
  clock.set(localInstant("2026-12-02", "08:00"));
  const next = await readPublicGraph(flow, learner.learner.username);
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal(next.body.data!.today, "2026-12-02");
  assert.equal(next.body.data!.currentStreakDays, 1);
});

await test("an address with no member behind it is not found", async () => {
  const response = await readPublicGraph(flow, "nobody_has_this_name");
  assert.equal(response.status, 404);
});

await flow.close();
