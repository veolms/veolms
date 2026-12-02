/**
 * What an instructor may not reach outside their own courses: the academy's
 * certificate settings, images and designs, and the list of every learner's
 * storage with their names and emails. Administrators keep all of it, and
 * instructors keep their own courses' certificates and learners.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const learner = await signedUpLearner(flow, "boundlearner");

const account = await signedUpLearner(flow, "boundteacher");
await grantPlatformRole(flow.database, {
  userId: account.userId,
  roleId: SYSTEM_ROLES.instructor.id,
});
// As on a database seeded before this: the permission is still there, and
// the route refuses all the same.
const storageRead = await flow.database
  .selectFrom("permissions")
  .select("id")
  .where("permission_key", "=", "storage.read")
  .executeTakeFirstOrThrow();

/** Signed in again, so nothing of an earlier answer is kept. */
async function signedInInstructor() {
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return client;
}

const instructor = await signedInInstructor();
const offeredToInstructor = (
  await instructor.get<{ permissions: string[] }>("/v1/me/capabilities")
).body.data!.permissions.includes("storage.read");

test.after(async () => {
  await flow.database
    .deleteFrom("role_permissions")
    .where("role_id", "=", SYSTEM_ROLES.instructor.id)
    .where("permission_id", "=", storageRead.id)
    .execute();
  await flow.close();
});

test("an instructor cannot change the academy's certificate settings or images", async () => {
  const file = { contentType: "image/png", fileSize: 1000 };
  for (const refused of [
    await instructor.put("/v1/certificates/settings", { thresholdPercent: 50 }),
    await instructor.put("/v1/certificates/settings", { autoIssue: false }),
    await instructor.post("/v1/certificates/settings/signature/presign", file),
    await instructor.post("/v1/certificates/settings/signature", {
      uploadId: crypto.randomUUID(),
      contentType: "image/png",
    }),
    await instructor.delete("/v1/certificates/settings/badge"),
  ]) {
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
  }
  const settings = await admin.get<{ thresholdPercent: number }>(
    "/v1/certificates/settings",
  );
  assert.equal(settings.status, 200);
  const unchanged = await admin.put<{ thresholdPercent: number }>(
    "/v1/certificates/settings",
    { thresholdPercent: settings.body.data!.thresholdPercent },
  );
  assert.equal(unchanged.status, 200, JSON.stringify(unchanged.body));
});

test("an instructor cannot upload, change or finalise a certificate design", async () => {
  const id = crypto.randomUUID();
  for (const refused of [
    await instructor.get("/v1/certificates/designs"),
    await instructor.post("/v1/certificates/designs/presign", {
      contentType: "application/pdf",
      fileSize: 1000,
    }),
    await instructor.post("/v1/certificates/designs/builtin/activate"),
    await instructor.delete(`/v1/certificates/designs/${id}`),
  ]) {
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
  }
  assert.equal((await admin.get("/v1/certificates/designs")).status, 200);
  assert.equal(
    (await admin.post("/v1/certificates/designs/builtin/activate")).status,
    200,
  );
});

test("an instructor cannot list every learner's storage, name and email", async () => {
  for (const granted of [false, true]) {
    if (granted) {
      await flow.database
        .insertInto("role_permissions")
        .values({
          role_id: SYSTEM_ROLES.instructor.id,
          permission_id: storageRead.id,
          effect: "allow",
        })
        .onConflict((conflict) => conflict.doNothing())
        .execute();
      clearAllCaches();
    }
    const client = await signedInInstructor();
    for (const path of [
      "/v1/storage/learners",
      `/v1/storage/learners/${learner.userId}`,
      "/v1/storage/settings",
    ]) {
      const refused = await client.get(path);
      assert.equal(refused.status, 403, path);
      assert.doesNotMatch(
        JSON.stringify(refused.body),
        new RegExp(learner.learner.email, "iu"),
      );
    }
    // Their own space is theirs to see.
    assert.equal((await client.get("/v1/storage/me")).status, 200);
  }
  assert.equal((await admin.get("/v1/storage/learners")).status, 200);
  assert.equal(
    (await admin.get(`/v1/storage/learners/${learner.userId}`)).status,
    200,
  );
});

test("instructors are not offered the student storage screen", async () => {
  const offered = async (client: typeof instructor) =>
    (
      await client.get<{ permissions: string[] }>("/v1/me/capabilities")
    ).body.data!.permissions.includes("storage.read");
  // Read before the test above granted it by hand.
  assert.equal(offeredToInstructor, false);
  assert.equal(await offered(admin), true);
});

test("an instructor still runs their own course's certificates", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{}, {}, {}],
  });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: account.userId })
    .where("id", "=", course.id)
    .execute();
  await flow.database
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  const student = await signedUpLearner(flow, "boundstudent");
  await student.client.patch("/v1/auth/me", { displayName: "Bound Student" });
  assert.equal((await enrollForFree(student.client, course)).status, 200);
  const client = await signedInInstructor();
  const candidates = await client.get<{ items: { userId: string }[] }>(
    `/v1/certificates/admin/courses/${course.id}/candidates`,
  );
  assert.equal(candidates.status, 200, JSON.stringify(candidates.body));
  assert.ok(
    candidates.body.data!.items.some((item) => item.userId === student.userId),
  );
  const issued = await client.post(
    `/v1/certificates/admin/courses/${course.id}/issue`,
    { userId: student.userId },
  );
  assert.ok(issued.status < 300, JSON.stringify(issued.body));
});
