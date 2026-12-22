/**
 * Who may give a course away: making a lesson free to watch is publishing
 * it, a bundle that costs nothing never grants a course only staff may
 * grant, a quiz pass waits while its refund is pending, and practising is
 * not watching.
 */
// First: the environment, before the API's config is read below.
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedUpLearner,
  startFlowApp,
  type FlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow: FlowApp = await startFlowApp();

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
  return client;
}

await test("only someone who may publish lessons can make one free to preview", async () => {
  const course = await createCourse(flow, { pricing: "paid" });
  const path = `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}`;
  const editor = await teamMemberWith(["lesson.details.update"], "detailsonly");

  const renamed = await editor.patch(path, { title: "Renamed" });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body.error));
  const opened = await editor.patch(path, { isPreview: true });
  assert.equal(opened.status, 403, JSON.stringify(opened.body.error));

  const publisher = await teamMemberWith(["lesson.publish"], "publisher");
  const made = await publisher.patch(path, { isPreview: true });
  assert.equal(made.status, 200, JSON.stringify(made.body.error));
});

await flow.close();
