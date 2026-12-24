/**
 * What must never work with a connected AI app, and what ends a connection:
 * a change of the account's email, "sign out everywhere", its second step
 * switched off, its staff role gone. The admin's switch survives a save of
 * the other security settings.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { enrolTotp } from "./setup/flow-mfa.ts";

// App modules load after the flow setup has pointed the settings at the
// flow database.
const { createAiConnectionService } =
  await import("../../src/modules/auth/ai-connections/ai-connections.service.ts");
const { createSessionService } =
  await import("../../src/modules/auth/session/session.service.ts");
const { createPendingActionService } =
  await import("../../src/modules/veo-ai/confirm/pending-actions.service.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const connections = createAiConnectionService({
  database: flow.database,
  sessionService: createSessionService({ database: flow.database }),
});
const pending = createPendingActionService({ database: flow.database });

/** An instructor with an authenticator app, signed in. */
async function staff(label: string) {
  const { userId, learner } = await signedUpLearner(flow, label);
  await grantPlatformRole(flow.database, {
    userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  clearAllCaches();
  const client = flow.visitor();
  assert.equal((await client.signIn(learner.email)).status, 200);
  const codes = await enrolTotp(client);
  return { client, userId, email: learner.email, codes };
}

/** A working key of the person, with a request waiting for their Confirm. */
async function keyWithRequest(userId: string) {
  const { key, connection } = await connections.createKey(
    {
      userId,
      appName: "Test key",
      scopes: ["procodrr.read"],
      mfaAt: new Date(),
    },
    flow.database,
  );
  const { confirmId } = await pending.create(
    { id: userId, connectionId: connection.id },
    {
      door: "courses_change",
      action: "publish_course",
      courseId: null,
      input: {},
      stamp: null,
      summary: "Publish.",
      pageSummary: "Publish.",
      proof: false,
    },
  );
  assert.ok(await connections.authenticate(key), "the key works at first");
  return { key, connectionId: connection.id, confirmId };
}

async function assertEnded(
  made: Awaited<ReturnType<typeof keyWithRequest>>,
  why: string,
) {
  // Read before the key is tried: trying it would end it by itself.
  const row = await flow.database
    .selectFrom("ai_connections")
    .select("revoked_at")
    .where("id", "=", made.connectionId)
    .executeTakeFirstOrThrow();
  assert.ok(row.revoked_at, `${why}: revoked`);
  const request = await flow.database
    .selectFrom("pending_actions")
    .select("state")
    .where("id", "=", made.confirmId)
    .executeTakeFirstOrThrow();
  assert.equal(request.state, "cancelled", `${why}: its request`);
  assert.equal(await connections.authenticate(made.key), null, why);
}

await test("the switch for AI apps is off until an admin turns it on, and other saves leave it", async () => {
  const read = async () =>
    (
      await admin.get<{ settings: { security: { allowAiApps: boolean } } }>(
        "/v1/platform/settings",
      )
    ).body.data!.settings.security.allowAiApps;
  const save = (security: Record<string, unknown>) =>
    admin.patch("/v1/platform/settings", { security });
  assert.equal(await read(), false);
  assert.equal((await save({ allowAiApps: true })).status, 200);
  assert.equal(await read(), true);
  assert.equal((await save({ maxDevicesPerStudent: 3 })).status, 200);
  assert.equal(await read(), true);
  assert.equal((await save({ allowAiApps: false })).status, 200);
  assert.equal((await save({ maxDevicesPerStudent: 3 })).status, 200);
  assert.equal(await read(), false);
  assert.equal((await save({ allowAiApps: true })).status, 200);
});

await test("a new email address ends the person's connections", async () => {
  const person = await staff("mcpemail");
  const made = await keyWithRequest(person.userId);
  const other = await staff("mcpother");
  const untouched = await keyWithRequest(other.userId);
  const next = newLearner("mcpmoved").email;
  const base = "/v1/auth/me/contact-changes";
  const started = await person.client.post<{ id: string }>(base, {
    channel: "email",
  });
  const id = started.body.data!.id;
  await person.client.post(`${base}/${id}/current`, {
    code: flow.email.lastCodeFor(person.email),
  });
  await person.client.post(`${base}/${id}/new`, { value: next });
  const done = await person.client.post(`${base}/${id}/confirm`, {
    value: next,
    code: flow.email.lastCodeFor(next),
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "email change");
  assert.ok(await connections.authenticate(untouched.key), "another person's");
});

await test("signing out everywhere ends the person's connections", async () => {
  const person = await staff("mcpsignout");
  const made = await keyWithRequest(person.userId);
  // The page first asks for a code by email; that step has its own tests.
  await flow.database
    .updateTable("sessions")
    .set({ active_sessions_verified_at: new Date() })
    .where("user_id", "=", person.userId)
    .execute();
  const done = await person.client.post("/v1/auth/sessions/revoke-all");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "sign out everywhere");
});

await test("switching the authenticator app off ends the person's connections", async () => {
  const person = await staff("mcpmfaoff");
  const made = await keyWithRequest(person.userId);
  const done = await person.client.delete("/v1/auth/totp");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "authenticator off");
});

await test("setting up a new authenticator app ends the person's connections", async () => {
  const person = await staff("mcpmfanew");
  const made = await keyWithRequest(person.userId);
  await enrolTotp(person.client);
  await assertEnded(made, "new authenticator");
});

await test("losing the staff role ends the person's connections", async () => {
  const person = await staff("mcprole");
  const made = await keyWithRequest(person.userId);
  const done = await admin.put(`/v1/team/members/${person.userId}/roles`, {
    roleIds: [],
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await assertEnded(made, "role removed");
});

await flow.close();
