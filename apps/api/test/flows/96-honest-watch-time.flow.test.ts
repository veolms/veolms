/**
 * Watch time is limited by the time that really passed, so that saves sent
 * together do not count it twice. This limit must cost an honest learner
 * nothing: at any speed the player offers as a button, on two devices, after
 * a lost connection or a long pause, every second they played counts, and so
 * do their streak day and their certificate.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import { localInstant, readSummary } from "./setup/streak-scenario.ts";
import { createTestClock } from "./setup/test-clock.ts";

const clock = createTestClock(localInstant("2026-12-01", "09:30"));
const flow = await startFlowApp({ clock });
after(() => flow.close());

async function learnerWithCourse() {
  clock.set(localInstant("2026-12-01", "09:30"));
  const course = await createCourse(flow, { pricing: "free" });
  const account = await signedUpLearner(flow);
  assert.equal((await enrollForFree(account.client, course)).status, 200);
  return { course, ...account };
}

/** The player's save: what was played since this device's last one. */
async function save(
  client: FlowClient,
  course: FlowCourse,
  watchedSeconds: number,
  { lesson = 1, percent = 10 } = {},
) {
  const response = await client.post(
    `/v1/learning-progress/${course.slug}/batch`,
    {
      items: [
        {
          lessonId: course.lessons[lesson - 1]!.id,
          progressPercent: percent,
        },
      ],
      watchedSeconds,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
}

/** Plays for `minutes`, saving once a minute as the page does. */
async function watch(
  client: FlowClient,
  course: FlowCourse,
  minutes: number,
  speed = 1,
) {
  for (let minute = 0; minute < minutes; minute += 1) {
    clock.advance(60);
    await save(client, course, 60 * speed);
  }
}

for (const speed of [2, 3]) {
  test(`a learner watching at ${speed}x is credited every second played`, async () => {
    const { client, course } = await learnerWithCourse();
    await watch(client, course, 30, speed);
    const summary = await readSummary(client);
    assert.equal(summary.todaySeconds, 30 * 60 * speed);
    assert.equal(summary.currentStreakDays, 1);
  });
}

test("a phone and a laptop playing at the same time are both credited", async () => {
  const { client: laptop, learner, course } = await learnerWithCourse();
  const phone = flow.visitor();
  assert.equal((await phone.signIn(learner.email)).status, 200);

  // Each saves once a minute, the phone a second after the laptop.
  for (let minute = 0; minute < 25; minute += 1) {
    clock.advance(59);
    await save(laptop, course, 60);
    clock.advance(1);
    await save(phone, course, 60);
  }

  const summary = await readSummary(laptop);
  assert.equal(summary.todaySeconds, 2 * 25 * 60);
  assert.equal(summary.currentStreakDays, 1);
});

test("what was watched without internet counts when it is sent later", async () => {
  const { client, course } = await learnerWithCourse();
  await watch(client, course, 5);
  // Ten minutes at 2x while nothing could be sent, then one save.
  clock.advance(10 * 60);
  await save(client, course, 20 * 60);
  await watch(client, course, 5, 3);
  assert.equal((await readSummary(client)).todaySeconds, (5 + 20 + 15) * 60);
});

test("a phone back online is credited though the laptop saved a moment before", async () => {
  const { client: laptop, learner, course } = await learnerWithCourse();
  const phone = flow.visitor();
  assert.equal((await phone.signIn(learner.email)).status, 200);

  // The phone plays along without internet for all of these ten minutes.
  await watch(laptop, course, 10);
  await save(phone, course, 10 * 60);
  assert.equal((await readSummary(laptop)).todaySeconds, 2 * 10 * 60);
});

test("a pause of a few hours costs no watch time, streak day or certificate", async () => {
  const { client, userId, course } = await learnerWithCourse();
  await flow.database
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  const profile = await client.patch("/v1/auth/me", {
    displayName: "Honest Learner",
  });
  assert.equal(profile.status, 200);

  await watch(client, course, 10);
  clock.advance(4 * 60 * 60);
  await watch(client, course, 40);
  for (const lesson of [1, 2, 3]) {
    await save(client, course, 0, { lesson, percent: 100 });
  }

  const summary = await readSummary(client);
  assert.equal(summary.todaySeconds, 50 * 60);
  assert.equal(summary.todayCompletions, 3);
  assert.equal(summary.currentStreakDays, 1);
  const certificate = await client.get<{ state: string }>(
    `/v1/certificates/courses/${course.slug}`,
  );
  assert.equal(certificate.body.data?.state, "issued", userId);
});

test("a learner in the middle of a lesson when the limit goes live loses nothing", async () => {
  const { client, userId, course } = await learnerWithCourse();
  await watch(client, course, 5, 3);
  // As the version before left them: saved progress, nothing on the limit.
  await flow.database
    .deleteFrom("learning_watch_allowances")
    .where("user_id", "=", userId)
    .execute();
  await watch(client, course, 5, 3);
  assert.equal((await readSummary(client)).todaySeconds, 10 * 60 * 3);
});
