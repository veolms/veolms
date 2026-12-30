/** `certificate.issued` is recorded when one is really made, and only then. */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mock, test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  addEndpoint,
  clearWebhooks,
  recordedEvents,
  whileRecordingFails,
} from "./setup/flow-webhooks.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
await clearWebhooks(database);
await addEndpoint(database, { eventTypes: ["certificate.issued"] });
test.before(async () => {
  await admin.put("/v1/certificates/settings", { autoIssue: false });
});
test.after(async () => {
  await admin.put("/v1/certificates/settings", { autoIssue: true });
  await clearWebhooks(database);
  await flow.close();
});

async function finishedCourse(label: string) {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: Array.from({ length: 3 }, () => ({ video: "none" })),
  });
  await database
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  const { client, userId } = await signedUpLearner(flow, label);
  assert.ok((await enrollForFree(client, course)).status < 300);
  const named = await client.patch("/v1/auth/me", { displayName: "Asha Rao" });
  assert.equal(named.status, 200);
  const progress = await client.post(
    `/v1/learning-progress/${course.slug}/batch`,
    {
      items: course.lessons.map((lesson) => ({
        lessonId: lesson.id,
        progressPercent: 100,
      })),
      watchedSeconds: 30,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.ok(progress.status < 300);
  const claim = () =>
    client.post<{ code: string; verifyUrl: string; issuedOn: string }>(
      `/v1/certificates/courses/${course.slug}/claim`,
      {},
    );
  return { course, userId, claim };
}

test("claimed several times at once: one event with what is on it", async () => {
  const { course, userId, claim } = await finishedCourse("certevent");
  const claims = await Promise.all([claim(), claim(), claim()]);
  const made = claims.find((answer) => answer.status === 201);
  assert.ok(made, JSON.stringify(claims.map((answer) => answer.body)));
  await claim();

  const [event, ...more] = await recordedEvents<{
    certificate: Record<string, string>;
  }>(database, "certificate.issued", userId);
  assert.equal(more.length, 0);
  assert.equal(event!.course_id, course.id);
  const { certificate } = event!.facts;
  assert.equal(certificate.code, made.body.data!.code.replaceAll("-", ""));
  assert.equal(certificate.verifyUrl, made.body.data!.verifyUrl);
  assert.equal(certificate.nameOnCertificate, "Asha Rao");
  assert.match(certificate.issuedOn!, /^\d{4}-\d{2}-\d{2}$/u);
});

test("when recording fails the certificate is still issued", async () => {
  const { userId, claim } = await finishedCourse("certunrecorded");
  const logged = mock.method(console, "error", () => undefined);
  await whileRecordingFails(database, async () => {
    assert.equal((await claim()).status, 201);
  });
  logged.mock.restore();
  assert.deepEqual(
    await recordedEvents(database, "certificate.issued", userId),
    [],
  );
});
