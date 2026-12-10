/**
 * Points, badges and leaderboards: nothing is awarded from a client request,
 * a draft rule version awards nothing, an activated version awards each
 * server-recorded event once, and a learner appears in the ranking only after
 * opting in.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  earnSeconds,
  firstWatch,
  localInstant,
  setGoalSettings,
} from "./setup/streak-scenario.ts";
import { createTestClock } from "./setup/test-clock.ts";

const clock = createTestClock("2026-12-01T04:00:00.000Z");
const flow = await startFlowApp({ clock });

function pointsRules(overrides: Record<string, unknown> = {}) {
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

interface GamificationSummary {
  allTimePoints: number;
  weeklyPoints: number;
  monthlyPoints: number;
  todayPoints: number;
  breakdown: { category: string; points: number }[];
  leaderboardVisible: boolean;
  showAchievements: boolean;
}

async function readGamificationSummary(
  client: FlowClient,
): Promise<GamificationSummary> {
  const response = await client.get<GamificationSummary>(
    "/v1/gamification/points/summary",
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

async function qualifiedLearningDay(
  learner: FlowClient,
  course: Awaited<ReturnType<typeof createCourse>>,
) {
  // 48 minutes of a 60-minute day: exactly the default 80% streak line.
  await firstWatch(learner, course, 300);
  await earnSeconds(learner, course, clock, 2400);
  await earnSeconds(learner, course, clock, 180);
}

async function activateEnabledRules(admin: FlowClient) {
  const created = await admin.post<{
    id: string;
    status: string;
    version: number;
  }>("/v1/gamification/admin/rules", {
    rules: pointsRules(),
    activate: false,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.data!.status, "draft");

  const activated = await admin.post<{ id: string; status: string }>(
    `/v1/gamification/admin/rules/${created.body.data!.id}/activate`,
    {},
  );
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  assert.equal(activated.body.data!.status, "active");
  return activated.body.data!;
}

await test("a draft version awards nothing; an active one awards each event once", async () => {
  clock.set(localInstant("2026-12-01", "09:30"));
  const course = await createCourse(flow, { pricing: "free" });
  const learner = await signedUpLearner(flow, "points");
  await enrollForFree(learner.client, course);
  await setGoalSettings(learner.client, 60);
  await qualifiedLearningDay(learner.client, course);

  const admin = await signedInAdmin(flow);

  // The seeded version is a draft and every reward in it is disabled.
  const seeded = await admin.get<{
    versions: { version: number; status: string }[];
  }>("/v1/gamification/admin/rules");
  assert.equal(seeded.status, 200);
  assert.ok(
    seeded.body.data!.versions.some(
      (version) => version.version === 1 && version.status === "draft",
    ),
  );

  const before = await admin.post<{ points: number }>(
    "/v1/gamification/admin/process",
    { confirm: true },
  );
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.data!.points, 0, "a draft awards nothing");

  assert.equal(
    (await readGamificationSummary(learner.client)).allTimePoints,
    0,
  );

  await activateEnabledRules(admin);

  const first = await admin.post<{ points: number }>(
    "/v1/gamification/admin/process",
    { confirm: true },
  );
  assert.equal(first.status, 200, JSON.stringify(first.body));
  // This learner earns 10 for the qualified day (the 100% goal was not
  // reached). Other learners from earlier files may also be awarded in the
  // same cycle, so the cycle total is only a lower bound here.
  assert.ok(first.body.data!.points >= 10);

  const summary = await readGamificationSummary(learner.client);
  assert.equal(summary.allTimePoints, 10);
  assert.equal(summary.todayPoints, 10);
  assert.deepEqual(summary.breakdown, [
    { category: "DAILY_LEARNING", points: 10 },
  ]);

  const history = await learner.client.get<{ entries: { points: number }[] }>(
    "/v1/gamification/points/history",
  );
  assert.equal(history.status, 200);
  assert.equal(history.body.data!.entries.length, 1);

  // Running the same cycle again is free: the ledger's dedupe key is unique.
  const second = await admin.post<{ points: number }>(
    "/v1/gamification/admin/process",
    { confirm: true },
  );
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.data!.points, 0);
  assert.equal(
    (await readGamificationSummary(learner.client)).allTimePoints,
    10,
  );
});

await test("a learner is hidden from the leaderboard until they opt in", async () => {
  clock.set(localInstant("2026-12-01", "10:30"));
  const course = await createCourse(flow, { pricing: "free" });
  const learner = await signedUpLearner(flow, "ranking");
  await enrollForFree(learner.client, course);
  await setGoalSettings(learner.client, 60);
  await qualifiedLearningDay(learner.client, course);

  const admin = await signedInAdmin(flow);
  await activateEnabledRules(admin);
  await admin.post("/v1/gamification/admin/process", { confirm: true });

  // Default: not listed and no rank leaked.
  const hidden = await learner.client.get<{
    entries: { userId: string }[];
    me: unknown;
  }>("/v1/gamification/leaderboard?period=weekly");
  assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
  assert.ok(
    hidden.body.data!.entries.every((entry) => entry.userId !== learner.userId),
  );
  assert.equal(hidden.body.data!.me, null);

  const optedIn = await learner.client.put("/v1/gamification/settings", {
    leaderboardVisible: true,
    showAchievements: true,
  });
  assert.equal(optedIn.status, 200, JSON.stringify(optedIn.body));

  const visible = await learner.client.get<{
    entries: { userId: string; rank: number }[];
    me: { rank: number; points: number } | null;
  }>("/v1/gamification/leaderboard?period=weekly");
  assert.equal(visible.status, 200, JSON.stringify(visible.body));
  const own = visible.body.data!.entries.find(
    (entry) => entry.userId === learner.userId,
  );
  assert.ok(own, "the opted-in learner is listed");
  assert.equal(own.rank, visible.body.data!.me!.rank);
  assert.equal(visible.body.data!.me!.points, 10);

  const profile = await learner.client.get<{
    username: string;
    totalPoints: number;
    rank: number | null;
    achievements: unknown[];
  }>(`/v1/gamification/public/${learner.learner.username}`);
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  assert.equal(profile.body.data!.totalPoints, 10);
  assert.ok(profile.body.data!.rank !== null);
});

await test("an admin correction is a new audited entry and a retry does not double it", async () => {
  clock.set(localInstant("2026-12-01", "11:30"));
  const learner = await signedUpLearner(flow, "adjust");
  const admin = await signedInAdmin(flow);

  const body = {
    userId: learner.userId,
    points: 25,
    reason: "Manual correction for the flow test",
    idempotencyKey: "flow-adjustment-0001",
  };

  const first = await admin.post<{
    awarded: boolean;
    ledgerEntryId: string | null;
  }>("/v1/gamification/admin/adjustments", body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.data!.awarded, true);
  assert.ok(first.body.data!.ledgerEntryId);

  const retry = await admin.post<{
    awarded: boolean;
    ledgerEntryId: string | null;
  }>("/v1/gamification/admin/adjustments", body);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.data!.awarded, false);
  assert.equal(retry.body.data!.ledgerEntryId, null);

  const summary = await readGamificationSummary(learner.client);
  assert.equal(summary.allTimePoints, 25);
});

await test("a granted badge is an award row and stacks per period", async () => {
  clock.set(localInstant("2026-12-01", "12:30"));
  const learner = await signedUpLearner(flow, "badge");
  const admin = await signedInAdmin(flow);

  for (const [index, period] of [
    ["2026-11-01", "2026-11-30"],
    ["2026-12-01", "2026-12-31"],
  ].entries()) {
    const granted = await admin.post<{ awarded: boolean }>(
      "/v1/gamification/admin/achievements/grant",
      {
        userId: learner.userId,
        achievementKey: "monthly_champion",
        periodStart: period[0],
        periodEnd: period[1],
        idempotencyKey: `flow-badge-${index}`,
      },
    );
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
    assert.equal(granted.body.data!.awarded, true);
  }

  const badges = await learner.client.get<{
    active: { achievementKey: string }[];
    history: { achievementKey: string }[];
    counts: { achievementKey: string; count: number }[];
  }>("/v1/gamification/achievements");
  assert.equal(badges.status, 200, JSON.stringify(badges.body));
  assert.equal(
    badges.body.data!.history.filter(
      (award) => award.achievementKey === "monthly_champion",
    ).length,
    2,
  );
  assert.equal(
    badges.body.data!.counts.find(
      (count) => count.achievementKey === "monthly_champion",
    )?.count,
    2,
  );
});

await test("paging one entry at a time keeps every learner on a points tie", async () => {
  // A fresh week so only this test's learners are ranked: each earns the
  // same 10 points, which is exactly where a mixed-direction keyset can
  // drop or repeat rows.
  clock.set(localInstant("2026-12-08", "09:30"));
  const course = await createCourse(flow, { pricing: "free" });
  const learners: Awaited<ReturnType<typeof signedUpLearner>>[] = [];
  for (const label of ["tiealpha", "tiebravo", "tiecharlie"]) {
    const learner = await signedUpLearner(flow, label);
    await enrollForFree(learner.client, course);
    await setGoalSettings(learner.client, 60);
    await qualifiedLearningDay(learner.client, course);
    learners.push(learner);
  }

  const admin = await signedInAdmin(flow);
  await activateEnabledRules(admin);
  const processed = await admin.post("/v1/gamification/admin/process", {
    confirm: true,
  });
  assert.equal(processed.status, 200, JSON.stringify(processed.body));

  for (const learner of learners) {
    const optedIn = await learner.client.put("/v1/gamification/settings", {
      leaderboardVisible: true,
      showAchievements: true,
    });
    assert.equal(optedIn.status, 200, JSON.stringify(optedIn.body));
  }

  const seen: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page += 1) {
    const url: string = cursor
      ? `/v1/gamification/leaderboard?period=weekly&limit=1&cursor=${encodeURIComponent(cursor)}`
      : "/v1/gamification/leaderboard?period=weekly&limit=1";
    const response = await learners[0]!.client.get<{
      entries: { userId: string }[];
      nextCursor: string | null;
    }>(url);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    for (const entry of response.body.data!.entries) seen.push(entry.userId);
    cursor = response.body.data!.nextCursor;
    if (!cursor) break;
  }

  for (const learner of learners) {
    assert.equal(
      seen.filter((id) => id === learner.userId).length,
      1,
      `${learner.learner.username} appears exactly once`,
    );
  }
  assert.equal(seen.length, 3);
});

await test("a rule version cannot start before the active version or in the future", async () => {
  // Later than the previous tests' clock, so activating a new version is
  // still valid.
  clock.set(localInstant("2026-12-10", "09:30"));
  const admin = await signedInAdmin(flow);
  await activateEnabledRules(admin);

  // Starting a new version before the active one's start would invert the
  // stored effective window.
  const inverted = await admin.post("/v1/gamification/admin/rules", {
    rules: pointsRules(),
    activate: true,
    effectiveFrom: "2026-01-01T00:00:00Z",
  });
  assert.equal(inverted.status, 409, JSON.stringify(inverted.body));
  assert.equal(inverted.body.error?.code, "RULE_VERSION_INVERTED");

  // An activation that starts in the future would leave the current period
  // without an active version.
  const future = await admin.post("/v1/gamification/admin/rules", {
    rules: pointsRules(),
    activate: true,
    effectiveFrom: "2027-01-01T00:00:00Z",
  });
  assert.equal(future.status, 400, JSON.stringify(future.body));
  assert.equal(future.body.error?.code, "RULE_EFFECTIVE_FROM_IN_FUTURE");

  // A draft may still be future dated; only its later activation is refused.
  const draft = await admin.post<{ id: string; status: string }>(
    "/v1/gamification/admin/rules",
    {
      rules: pointsRules(),
      activate: false,
      effectiveFrom: "2027-01-01T00:00:00Z",
    },
  );
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal(draft.body.data?.status, "draft");

  const versionId = draft.body.data?.id;
  const activateFuture = await admin.post(
    `/v1/gamification/admin/rules/${versionId}/activate`,
    {
      effectiveFrom: "2027-01-01T00:00:00Z",
    },
  );
  assert.equal(activateFuture.status, 400, JSON.stringify(activateFuture.body));
  assert.equal(
    activateFuture.body.error?.code,
    "RULE_EFFECTIVE_FROM_IN_FUTURE",
  );
});

await test("a once-mode achievement is granted once per user", async () => {
  clock.set(localInstant("2026-12-01", "15:30"));
  const learner = await signedUpLearner(flow, "oncemode");
  const admin = await signedInAdmin(flow);

  // The seeded "all_time" definition ships inactive; activate it.
  const updated = await admin.patch(
    "/v1/gamification/admin/achievements/all_time",
    { isActive: true },
  );
  assert.equal(updated.status, 200, JSON.stringify(updated.body));

  const first = await admin.post<{
    awarded: boolean;
  }>("/v1/gamification/admin/achievements/grant", {
    userId: learner.userId,
    achievementKey: "all_time",
    idempotencyKey: "flow-once-0001",
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.data!.awarded, true);

  // A once-mode achievement has one award per user regardless of the
  // idempotency key.
  const second = await admin.post<{
    awarded: boolean;
  }>("/v1/gamification/admin/achievements/grant", {
    userId: learner.userId,
    achievementKey: "all_time",
    idempotencyKey: "flow-once-0002",
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.data!.awarded, false);

  const badges = await learner.client.get<{
    history: { achievementKey: string }[];
  }>("/v1/gamification/achievements");
  assert.equal(badges.status, 200, JSON.stringify(badges.body));
  assert.equal(
    badges.body.data!.history.filter(
      (award) => award.achievementKey === "all_time",
    ).length,
    1,
  );
});

await flow.close();
