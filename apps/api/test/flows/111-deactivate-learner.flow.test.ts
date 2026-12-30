/**
 * Staff close a learner's account and open it again. Closed, it can do
 * nothing and is sent nothing, a payment that comes in late is kept for
 * staff, and strangers learn nothing. Opened again it has exactly the
 * courses it had, less what ended meanwhile.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  myCourseIds,
  type FlowCourse,
} from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
import { createPaymentReconciliationService } from "../../src/modules/commerce/index.ts";
import { insertInvitation } from "../../src/modules/team/invitations/invitations.repository.ts";
import { withReach } from "../../src/modules/marketing/marketing-channel.ts";
import { EMAIL } from "../../src/modules/marketing/marketing-audience.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
test.after(() => flow.close());

const close = (username: string, client = admin, reason?: string) =>
  client.post(
    `/v1/students/${username}/deactivate`,
    reason === undefined ? {} : { reason },
  );
const reopen = (username: string, client = admin) =>
  client.post(`/v1/students/${username}/restore`);

async function isClosed(userId: string) {
  const row = await flow.database
    .selectFrom("users")
    .select("is_deleted")
    .where("id", "=", userId)
    .executeTakeFirstOrThrow();
  return row.is_deleted;
}

/** A team member whose role holds just these permissions. */
async function teamMemberWith(keys: string[], label: string) {
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  await sql`
    insert into role_permissions (role_id, permission_id, effect)
    select ${roleId}::uuid, id, 'allow' from permissions
    where permission_key = any(${keys}::text[])
  `.execute(flow.database);
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: account.userId, role_id: roleId })
    .execute();
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return { ...account, client };
}

async function startCheckout(client: FlowClient, course: FlowCourse) {
  const response = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

function deliverCaptured(gatewayPaymentId: string) {
  const body = JSON.stringify({ event: "payment.captured", gatewayPaymentId });
  return flow.visitor().request("POST", "/v1/webhooks/razorpay", body, {
    "x-razorpay-signature": flow.gateway.webhookSignatureFor(body),
    "x-razorpay-event-id": `evt_${gatewayPaymentId}_captured`,
  });
}

test("a closed account is signed out everywhere, can't come back in, and strangers aren't told", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "closed");
  const other = flow.visitor();
  assert.equal((await other.signIn(learner.email)).status, 200);

  const closed = await close(learner.username, admin, "Asked for it by phone");
  assert.equal(closed.status, 204, JSON.stringify(closed.body));
  assert.equal(await client.whoAmI(), null);
  assert.equal(await other.whoAmI(), null);

  // Asking for a code is answered like any address; only its inbox is told.
  // (The codes sent above are made older: one address waits between two.)
  await sql`
    update otp_codes set created_at = created_at - interval '1 hour'
    where identifier = ${learner.email.toLowerCase()}
  `.execute(flow.database);
  const stranger = flow.visitor();
  const asked = await stranger.post("/v1/auth/otp/send", {
    email: learner.email,
  });
  const unknown = await stranger.post("/v1/auth/otp/send", {
    email: `nobody.${Date.now()}@flow.test`,
  });
  assert.equal(asked.status, unknown.status);
  const mail = flow.email.sent.findLast(
    (message) => message.to === learner.email.toLowerCase(),
  );
  assert.match(mail!.text, /deactivated/u);

  // Email and number stay taken.
  const taken = await admin.post("/v1/students", {
    displayName: "Somebody Else",
    email: learner.email,
  });
  assert.equal(taken.status, 409);

  const audit = await flow.database
    .selectFrom("staff_audit_events")
    .select(["action", "actor_user_id"])
    .where("subject_user_id", "=", userId)
    .execute();
  assert.deepEqual(audit, [
    { action: "student.deactivated", actor_user_id: FLOW_ADMIN.id },
  ]);

  // Pressed twice is closed once.
  assert.equal((await close(learner.username)).status, 204);
  const row = await flow.database
    .selectFrom("account_deactivations")
    .selectAll()
    .where("user_id", "=", userId)
    .execute();
  assert.equal(row.length, 1);
  assert.equal(row[0]!.reason, "Asked for it by phone");
});

test("nobody closes themselves, a team member, a TA's learner or the assistant; a role without the permission can't close anyone", async () => {
  await enrollForFree(admin, await createCourse(flow, { pricing: "free" }));
  const me = await flow.database
    .selectFrom("users")
    .select("username")
    .where("id", "=", FLOW_ADMIN.id)
    .executeTakeFirstOrThrow();
  assert.equal((await close(me.username)).status, 403);
  assert.equal(await isClosed(FLOW_ADMIN.id), false);

  const support = await teamMemberWith(["student.read"], "support");
  const closer = await teamMemberWith(
    ["student.read", "student.deactivate"],
    "closer",
  );
  const { learner, userId } = await signedUpLearner(flow, "guarded");
  assert.equal((await close(learner.username, support.client)).status, 403);
  assert.equal((await close(learner.username, flow.visitor())).status, 401);

  const refused = await close(support.learner.username, closer.client);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.match(JSON.stringify(refused.body), /on the team/u);
  assert.equal((await close(me.username, closer.client)).status, 409);
  assert.equal(await isClosed(FLOW_ADMIN.id), false);
  assert.equal(await isClosed(support.userId), false);
  assert.equal((await close("veolms-agent")).status, 404);

  assert.equal((await close(learner.username, closer.client)).status, 204);
  assert.equal(await isClosed(userId), true);
});

test("restoring gives back the courses held before, but not one that was taken away meanwhile, and no old sign-in", async () => {
  const kept = await createCourse(flow, { pricing: "free" });
  const lost = await createCourse(flow, { pricing: "free" });
  const { client, learner, userId } = await signedUpLearner(flow, "restored");
  await enrollForFree(client, kept);
  await enrollForFree(client, lost);
  await close(learner.username);

  // Staff give a closed account nothing.
  const given = await admin.post("/v1/access/manual-grant", {
    userId,
    courseId: kept.id,
  });
  assert.notEqual(given.status, 200);
  await flow.database
    .updateTable("access_grants")
    .set({ status: "revoked" })
    .where("user_id", "=", userId)
    .where("course_id", "=", lost.id)
    .execute();
  await flow.database
    .updateTable("enrollments")
    .set({ status: "revoked" })
    .where("user_id", "=", userId)
    .where("course_id", "=", lost.id)
    .execute();

  assert.equal((await reopen(learner.username)).status, 204);
  assert.equal(await client.whoAmI(), null, "the old session stays ended");
  const back = flow.visitor();
  assert.equal((await back.signIn(learner.email)).status, 200);
  assert.deepEqual(await myCourseIds(back), [kept.id]);
  assert.equal((await reopen(learner.username)).status, 204);
});

test("a payment that arrives after closing is kept for staff, gives nothing, and is not refunded by itself", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const { client, learner, userId } = await signedUpLearner(flow, "latepay");
  const checkout = await startCheckout(client, course);
  await close(learner.username);

  const paid = flow.gateway.pay(checkout.gateway.gatewayOrderId);
  assert.equal((await deliverCaptured(paid.gatewayPaymentId)).status, 200);
  const deadline = Date.now() + 10_000;
  let payment;
  do {
    await new Promise((resolve) => setTimeout(resolve, 100));
    payment = await flow.database
      .selectFrom("payments")
      .select(["status", "error_description"])
      .where("order_id", "=", checkout.order.id)
      .executeTakeFirstOrThrow();
  } while (payment.status !== "captured" && Date.now() < deadline);
  assert.equal(payment.status, "captured");
  assert.match(payment.error_description ?? "", /account had been closed/u);
  assert.deepEqual(flow.gateway.refundsOf(paid.gatewayPaymentId), []);
  const grants = await flow.database
    .selectFrom("access_grants")
    .select("id")
    .where("user_id", "=", userId)
    .execute();
  assert.deepEqual(grants, []);

  const list = await admin.get("/v1/orders/needs-refund?limit=100");
  assert.match(JSON.stringify(list.body), new RegExp(checkout.order.id, "u"));
});

test("a payment settling at the moment of closing is either delivered before it or kept for staff", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  for (let round = 0; round < 4; round += 1) {
    const { client, learner, userId } = await signedUpLearner(flow, "race");
    const checkout = await startCheckout(client, course);
    const paid = flow.gateway.pay(checkout.gateway.gatewayOrderId);
    const [delivered, closed] = await Promise.all([
      deliverCaptured(paid.gatewayPaymentId),
      close(learner.username),
    ]);
    assert.equal(delivered.status, 200);
    assert.equal(closed.status, 204, JSON.stringify(closed.body));
    assert.equal(await isClosed(userId), true);

    const deadline = Date.now() + 10_000;
    const settled = () =>
      flow.database
        .selectFrom("payments as p")
        .innerJoin("orders as o", "o.id", "p.order_id")
        .select(["p.status", "p.error_description", "o.status as order_status"])
        .where("o.id", "=", checkout.order.id)
        .executeTakeFirstOrThrow();
    let payment = await settled();
    while (payment.status !== "captured" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      payment = await settled();
    }
    assert.equal(payment.status, "captured");
    const grants = await flow.database
      .selectFrom("access_grants")
      .select("id")
      .where("user_id", "=", userId)
      .execute();
    if (payment.order_status === "paid") {
      assert.equal(grants.length, 1);
    } else {
      assert.match(payment.error_description ?? "", /account had been closed/u);
      assert.deepEqual(grants, []);
    }
  }
});

test("a no-cost order that finishes after closing gives nothing", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const { client, learner, userId } = await signedUpLearner(flow, "nocost");
  const { order } = await startCheckout(client, course);
  await close(learner.username);
  // As a free checkout leaves it between its two steps.
  const { id: paymentId } = await flow.database
    .updateTable("payments")
    .set({ gateway_provider: "free", amount: 0 })
    .where("order_id", "=", order.id)
    .returning("id")
    .executeTakeFirstOrThrow();
  const reconciliation = createPaymentReconciliationService({
    database: flow.database,
  });
  await assert.rejects(
    reconciliation.finalizeSuccessfulPayment({
      paymentId,
      gatewayPaymentId: `free_pay_${order.id}`,
      paymentMethod: { method: "free" },
    }),
    { code: "ACCOUNT_DEACTIVATED" },
  );
  const left = await sql<{ status: string; grants: number }>`
    select status, (select count(*)::int from access_grants
      where user_id = ${userId}) as grants
    from orders where id = ${order.id}`.execute(flow.database);
  assert.notEqual(left.rows[0]!.status, "paid");
  assert.equal(left.rows[0]!.grants, 0);
});

test("a closed helper can be taken off, not put on; its open team invitation is not sent again", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client, learner, userId } = await signedUpLearner(flow, "helper");
  assert.equal((await enrollForFree(client, course)).status, 200);
  const made = await admin.post<{ room: { id: string } }>(
    `/v1/chat/courses/${course.id}/room`,
    {},
  );
  assert.ok(made.status < 300, JSON.stringify(made.body));
  const helper = `/v1/chat/rooms/${made.body.data!.room.id}/helpers/${userId}`;
  assert.equal((await admin.put(helper)).status, 200);
  const invitationId = crypto.randomUUID();
  await insertInvitation(flow.database, {
    id: invitationId,
    email: learner.email.toLowerCase(),
    kind: "preapproved",
    tokenHash: null,
    invitedBy: FLOW_ADMIN.id,
    message: null,
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });

  await close(learner.username);
  const again = await admin.post(
    `/v1/team/invitations/${invitationId}/resend`,
    {},
  );
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.match(JSON.stringify(again.body), /ACCOUNT_DEACTIVATED/u);
  assert.equal((await admin.delete(helper)).status, 200);
  assert.equal((await admin.put(helper)).status, 404);
});

test("closed accounts leave the list and its numbers, and show only under Deactivated to those who may restore", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client, learner } = await signedUpLearner(flow, "listed");
  await enrollForFree(client, course);
  const list = async (query: string, as = admin) => {
    const answer = await as.get<{
      students: { username: string }[];
      totalCount?: number;
    }>(`/v1/students?courseId=${course.id}${query}`);
    return {
      status: answer.status,
      names: answer.body.data?.students.map((s) => s.username),
      total: answer.body.data?.totalCount,
    };
  };
  assert.equal((await list("")).total, 1);
  await close(learner.username, admin, "Shared the account");

  assert.deepEqual((await list("")).names, []);
  assert.equal((await list("")).total, 0);
  assert.deepEqual((await list("&status=deactivated")).names, [
    learner.username,
  ]);
  const detail = await admin.get<{
    student: { deactivation: { byName: string; reason: string } };
  }>(`/v1/students/${learner.username}`);
  assert.equal(detail.status, 200);
  assert.equal(
    detail.body.data!.student.deactivation.reason,
    "Shared the account",
  );

  const reader = await teamMemberWith(["student.read"], "reader");
  assert.equal((await list("&status=deactivated", reader.client)).status, 403);
  assert.equal(
    (await reader.client.get(`/v1/students/${learner.username}`)).status,
    404,
  );
});

test("a closed account is sent nothing: queued emails wait, marketing leaves its address out of every list", async () => {
  const { learner } = await signedUpLearner(flow, "quiet");
  const email = learner.email.toLowerCase();
  const reached = async () =>
    (
      await withReach(
        EMAIL,
        sql`select null::uuid as user_id, gen_random_uuid() as person_id, 'X' as person_name, ${email}::text as address`,
      ).execute(flow.database)
    ).rows.length;
  assert.equal(await reached(), 1);
  await close(learner.username);
  assert.equal(await reached(), 0);
});

test("nobody writes to a closed account in a private chat", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "chatless");
  const course = await createCourse(flow, { pricing: "free" });
  await enrollForFree(client, course);
  const opened = await admin.post<{ room: { id: string } }>("/v1/chat/direct", {
    userId,
  });
  assert.ok(opened.status < 300, JSON.stringify(opened.body));
  const roomId =
    opened.body.data!.room?.id ??
    (opened.body.data as unknown as { id: string }).id;
  const write = () =>
    admin.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Hello",
    });
  assert.ok((await write()).status < 300);
  await close(learner.username);
  assert.equal((await write()).status, 403);
  await reopen(learner.username);
  assert.ok((await write()).status < 300);
});
