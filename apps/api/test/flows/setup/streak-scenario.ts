/**
 * Helpers for the learning-streak flow tests: a learner's goal settings, a
 * batch the player would send, and reading the home summary. Everything goes
 * through the API exactly as the web app does.
 */
import assert from "node:assert/strict";

import type { FlowClient } from "./flow-app.ts";
import type { FlowCourse } from "./flow-courses.ts";
import type { TestClock } from "./test-clock.ts";

export interface LearningSummary {
  configured: boolean;
  dailyGoalMinutes: number | null;
  todaySeconds: number;
  todayCompletions: number;
  todayPct: number;
  remainingSeconds: number;
  goalCompletedToday: boolean;
  weekSeconds: number;
  weekTargetSeconds: number;
  currentStreakDays: number;
  bestStreakDays: number;
  currentStreakStartDate: string | null;
  bestStreakStartDate: string | null;
  bestStreakEndDate: string | null;
  lastQualifiedDate: string | null;
  lastActivityDate: string | null;
  totalSeconds: number;
  totalQualifiedDays: number;
  todayGoalMinutes: number;
  todayRequiredSeconds: number | null;
  todayQualified: boolean;
  streakThresholdPercent: number | null;
}

/** A wall-clock instant on a date in the learner's zone (`Asia/Kolkata`). */
export function localInstant(date: string, time = "09:30"): Date {
  return new Date(`${date}T${time}:00+05:30`);
}

/** Sets the learner's goal (and zone) as the Settings page does. */
export async function setGoalSettings(
  client: FlowClient,
  dailyGoalMinutes: number,
  timeZone = "Asia/Kolkata",
) {
  const response = await client.put("/v1/learning/goal-settings", {
    dailyGoalMinutes,
    remindersEnabled: false,
    reminderDays: [],
    reminderTime: "19:00",
    timeZone,
  });
  assert.equal(
    response.status,
    200,
    `goal settings answered ${response.status}: ${JSON.stringify(response.body)}`,
  );
}

export async function readSummary(
  client: FlowClient,
): Promise<LearningSummary> {
  const response = await client.get<LearningSummary>("/v1/learning/summary");
  assert.equal(
    response.status,
    200,
    `summary answered ${response.status}: ${JSON.stringify(response.body)}`,
  );
  return response.body.data!;
}

interface WatchOptions {
  lessonId?: string;
  progressPercent?: number;
  positionSeconds?: number;
}

async function sendWatch(
  client: FlowClient,
  course: FlowCourse,
  watchedSeconds: number,
  options: WatchOptions,
) {
  const response = await client.post(
    `/v1/learning-progress/${course.slug}/batch`,
    {
      items: [
        {
          lessonId: options.lessonId ?? course.lessons[0]!.id,
          progressPercent: options.progressPercent ?? 10,
          positionSeconds: options.positionSeconds ?? 10,
        },
      ],
      watchedSeconds,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.equal(
    response.status,
    200,
    `batch answered ${response.status}: ${JSON.stringify(response.body)}`,
  );
}

/**
 * The learner's first-ever heartbeat. The API allows a first heartbeat up to
 * five minutes of playback, whatever the clock says.
 */
export async function firstWatch(
  client: FlowClient,
  course: FlowCourse,
  watchedSeconds = 300,
  options: WatchOptions = {},
) {
  assert.ok(
    watchedSeconds <= 300,
    "the first heartbeat earns at most 300 seconds",
  );
  await sendWatch(client, course, watchedSeconds, options);
}

/**
 * Sends a batch that the server's playback allowance can cover in full, after
 * moving the learning clock forward by the gap that allowance needs (three
 * seconds of playback for each second that passed, plus a little slack).
 */
export async function watch(
  client: FlowClient,
  course: FlowCourse,
  clock: TestClock,
  watchedSeconds: number,
  options: WatchOptions = {},
) {
  const gap = Math.max(0, Math.ceil((watchedSeconds - 30) / 3) + 1);
  clock.advance(gap);
  await sendWatch(client, course, watchedSeconds, options);
}

/**
 * Earns exactly `watchedSeconds` of credited time, in batches the allowance
 * covers. Use after `firstWatch`, or on a later day (a day's first heartbeat
 * is allowed as much as the gap since the last one, capped at two hours).
 */
export async function earnSeconds(
  client: FlowClient,
  course: FlowCourse,
  clock: TestClock,
  watchedSeconds: number,
  options: WatchOptions = {},
) {
  let remaining = watchedSeconds;
  let position = options.positionSeconds ?? 20;
  while (remaining > 0) {
    const chunk = Math.min(remaining, 21_600);
    await watch(client, course, clock, chunk, {
      ...options,
      positionSeconds: position,
    });
    position += 1;
    remaining -= chunk;
  }
}
