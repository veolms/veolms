import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

/**
 * Where a team permission stops (security audit, 27 Nov 2026):
 * - changing contact details reaches learners, not team members;
 * - a home-page upload cannot be a lesson's video.
 */
const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

/** A team member whose custom role holds just `permissionKeys`. */
async function teamMemberWith(permissionKeys: string[], label: string) {
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  for (const key of permissionKeys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: account.userId, role_id: roleId })
    .execute();
  // A new sign-in, so the session carries the role.
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return { ...account, client };
}

await test("a support role changes a learner's email, never a team member's or an admin's", async () => {
  const support = await teamMemberWith(
    ["student.read", "student.contact.update"],
    "contacthelp",
  );
  const learner = await signedUpLearner(flow, "plainlearner");

  const forLearner = await support.client.patch(
    `/v1/students/${learner.learner.username}/contact`,
    { email: `moved.${Date.now()}@flow.test`, phoneNo: null },
  );
  assert.equal(forLearner.status, 200, JSON.stringify(forLearner.body.error));

  // The admin is enrolled in a course, as owners testing their site are, so
  // the students list finds them.
  const course = await createCourse(flow, { pricing: "free" });
  await admin.post("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
  });
  const adminProfile = await flow.database
    .selectFrom("users")
    .select(["username", "email"])
    .where("id", "=", FLOW_ADMIN.id)
    .executeTakeFirstOrThrow();
  const forAdmin = await support.client.patch(
    `/v1/students/${adminProfile.username}/contact`,
    { email: "attacker@flow.test", phoneNo: null },
  );
  assert.equal(forAdmin.status, 403, JSON.stringify(forAdmin.body));
  const after = await flow.database
    .selectFrom("users")
    .select("email")
    .where("id", "=", FLOW_ADMIN.id)
    .executeTakeFirstOrThrow();
  assert.equal(
    after.email,
    adminProfile.email,
    "the admin's email is untouched",
  );

  // Another team member is protected the same way.
  const teammate = await teamMemberWith(["student.read"], "teammate");
  const forTeammate = await support.client.patch(
    `/v1/students/${teammate.learner.username}/contact`,
    { email: "attacker2@flow.test", phoneNo: null },
  );
  assert.equal(forTeammate.status, 403);

  // An admin still can.
  const byAdmin = await admin.patch(
    `/v1/students/${teammate.learner.username}/contact`,
    { email: `teammate.${Date.now()}@flow.test`, phoneNo: null },
  );
  assert.equal(byAdmin.status, 200, JSON.stringify(byAdmin.body.error));
});

await test("a lesson's video cannot be put on the public home page as an upload", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 999 });
  const lesson = await flow.database
    .selectFrom("course_lessons")
    .select("content_media_id")
    .where("id", "=", course.lessons[1]!.id)
    .executeTakeFirstOrThrow();
  assert.ok(lesson.content_media_id, "the paid lesson has a video");

  const current = await admin.get<{ settings: Record<string, unknown> }>(
    "/v1/home/page-settings",
  );
  assert.equal(current.status, 200);
  const settings =
    (current.body.data as { settings?: Record<string, unknown> }).settings ??
    (current.body.data as Record<string, unknown>);
  const saved = await admin.put("/v1/home/page-settings", {
    ...settings,
    heroVideo: {
      source: "upload",
      mediaId: lesson.content_media_id,
      fileName: "lesson.mp4",
    },
  });
  assert.equal(saved.status, 400, JSON.stringify(saved.body));
  assert.equal(saved.body.error?.code, "HERO_VIDEO_INVALID");
});

await flow.close();
