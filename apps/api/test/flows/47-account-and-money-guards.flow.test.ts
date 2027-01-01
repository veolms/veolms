/**
 * Guards around accounts and money: the owner hears of a changed or added
 * way to sign in, a changed one ends the sessions, sign-in keeps its limit
 * while the database does not answer, a sign-in owing its second step is
 * shown a visitor's navigation, an invitation is not replaced by someone
 * who may not change it, nobody verifies their own bank transfer, and a
 * bundle with an unpublished course is not sold.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { sql } from "kysely";

import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
import { config } from "../../src/config.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

test.after(() => flow.close());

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
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return { ...account, client, roleId };
}

/** A number no other test uses. */
function newNumber(): string {
  return `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
}

/** Messages to `address` that are not codes. */
function noticesTo(address: string): string[] {
  return flow.email.sent
    .filter((message) => message.to === address)
    .map((message) => `${message.subject}\n${message.text}`)
    .filter((message) => !/verification code/iu.test(message));
}

test("staff moving a learner's email tells the old address and signs the learner out", async () => {
  const support = await teamMemberWith(
    ["student.read", "student.contact.update"],
    "movehelp",
  );
  const { client, learner, userId } = await signedUpLearner(flow, "moved");
  const bystander = await signedUpLearner(flow, "bystander");
  assert.equal(await client.whoAmI(), userId);

  const moved = await support.client.patch(
    `/v1/students/${learner.username}/contact`,
    { email: newLearner("newplace").email, phoneNo: null },
  );

  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const told = noticesTo(learner.email);
  assert.equal(told.length, 1, JSON.stringify(told));
  assert.match(told[0]!, /email address .* was changed .* by the .* team/u);
  assert.match(told[0]!, /signed out/u);
  assert.equal(await client.whoAmI(), null, "the learner is signed out");
  assert.equal(await bystander.client.whoAmI(), bystander.userId);
  assert.equal(await support.client.whoAmI(), support.userId);
});

test("staff giving a number or removing a confirmed one tells the learner and signs them out", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "numbered");
  const given = newNumber();

  const add = await admin.patch(`/v1/students/${learner.username}/contact`, {
    email: learner.email,
    phoneNo: given,
  });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(noticesTo(learner.email).length, 1);
  // Every real change ends the sessions, an unconfirmed number's too.
  assert.equal(await client.whoAmI(), null);
  assert.equal((await client.signIn(learner.email)).status, 200);
  assert.equal(await client.whoAmI(), userId);

  await flow.database
    .updateTable("users")
    .set({ phone_verified_at: new Date() })
    .where("id", "=", userId)
    .execute();
  const removed = await admin.patch(
    `/v1/students/${learner.username}/contact`,
    { email: learner.email, phoneNo: null },
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.match(noticesTo(learner.email)[1]!, /mobile number .* was removed/u);
  assert.equal(await client.whoAmI(), null);
});

test("a number added with a session alone is told to the account's email", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "adder");
  const number = newNumber();
  const sent = await client.post("/v1/auth/me/phone/otp/send", {
    phoneNo: number,
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const verify = () =>
    client.post("/v1/auth/me/phone/otp/verify", {
      phoneNo: number,
      code: flow.sms.lastCodeFor(number),
    });

  const verified = await verify();

  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const told = noticesTo(learner.email);
  assert.equal(told.length, 1, JSON.stringify(told));
  assert.match(told[0]!, /mobile number was added/u);
  assert.ok(!told[0]!.includes(number), "the number is not spelled out");
  assert.equal(await client.whoAmI(), userId, "the learner stays signed in");
});

test("while the rate-limit table does not answer, sign-in codes stay limited", async () => {
  const usedUp = flow.visitor();
  for (let sent = 0; sent < 5; sent += 1) {
    const answer = await usedUp.post("/v1/auth/otp/send", {
      email: newLearner("flood").email,
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  }
  const fresh = flow.visitor();
  const send = (client: typeof fresh) =>
    client.post("/v1/auth/otp/send", { email: newLearner("flood").email });

  await flow.database.transaction().execute(async (trx) => {
    await sql`lock table rate_limit_counters in access exclusive mode`.execute(
      trx,
    );
    assert.equal(
      (await send(usedUp)).status,
      429,
      "what the database counted before still counts",
    );
    assert.equal((await send(fresh)).status, 200, "nobody is locked out");
    assert.equal(
      (await send(fresh)).status,
      429,
      "one process does not give out the whole limit",
    );
  });
});

test("before its second step, a staff sign-in is shown a visitor's navigation", async () => {
  const shown = async (client: typeof admin) =>
    (
      await client.get<{ roles: string[]; permissions: string[] }>(
        "/v1/navigation/sidenav",
      )
    ).body.data!;
  assert.ok((await shown(admin)).roles.includes("admin"));

  await flow.database
    .deleteFrom("otp_codes")
    .where("identifier", "=", FLOW_ADMIN.email.toLowerCase())
    .execute();
  Object.assign(config, { SKIP_ADMIN_MFA: false });
  try {
    const pending = flow.visitor();
    const signedIn = await pending.signIn(FLOW_ADMIN.email);
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    const nav = await shown(pending);
    assert.deepEqual(nav.roles, []);
    assert.deepEqual(nav.permissions, []);
  } finally {
    Object.assign(config, { SKIP_ADMIN_MFA: true });
  }
});

test("an invitation is not replaced by someone who may not change it", async () => {
  const inviter = await teamMemberWith(["team.read", "team.invite"], "inviter");
  const adminRole = await flow.database
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "admin")
    .executeTakeFirstOrThrow();
  const invitee = newLearner("invitee").email;
  const invite = (client: typeof admin, roleId: string) =>
    client.post<{
      results: { outcome: string; invitationId: string | null }[];
    }>("/v1/team/invitations", {
      emails: [invitee],
      roleIds: [roleId],
      kind: "invite",
    });
  const first = await invite(admin, adminRole.id);
  assert.equal(
    first.body.data?.results[0]?.outcome,
    "invited",
    JSON.stringify(first.body),
  );

  const replaced = await invite(inviter.client, inviter.roleId);

  assert.equal(replaced.body.data?.results[0]?.outcome, "failed");
  const roles = await flow.database
    .selectFrom("team_invitation_roles")
    .select("role_id")
    .where("invitation_id", "=", first.body.data!.results[0]!.invitationId!)
    .execute();
  assert.deepEqual(
    roles.map((row) => row.role_id),
    [adminRole.id],
  );
  // Whoever may hand out its roles still updates it.
  const again = await invite(admin, inviter.roleId);
  assert.equal(again.body.data?.results[0]?.outcome, "updated");
});

test("a bank transfer is verified by someone other than its reporter", async () => {
  const verifier = await teamMemberWith(["payment.manual.verify"], "verifier");
  const course = await createCourse(flow, { price: 900 });
  const order = await verifier.client.post<{ order: { id: string } }>(
    "/v1/checkout/orders",
    { items: [{ itemType: "course", courseId: course.id }] },
  );
  const { id: orderId } = await flow.database
    .selectFrom("orders")
    .select("id")
    .where("user_id", "=", verifier.userId)
    .executeTakeFirstOrThrow();
  assert.ok(order.status < 300, JSON.stringify(order.body));
  const reported = await verifier.client.post<{ id: string }>(
    `/v1/orders/${orderId}/manual-payment`,
    { paymentMethod: "bank_transfer", transactionReference: "FLOW47REF1" },
  );
  assert.ok(reported.status < 300, JSON.stringify(reported.body));
  const verify = (client: typeof admin) =>
    client.post<{ status: string }>(
      `/v1/manual-payments/${reported.body.data!.id}/verify`,
      { action: "verify" },
    );

  const own = await verify(verifier.client);

  assert.equal(own.status, 403, JSON.stringify(own.body));
  assert.equal(own.body.error?.code, "MANUAL_PAYMENT_OWN_REQUEST");
  const other = await verify(admin);
  assert.equal(other.status, 200, JSON.stringify(other.body));
  assert.equal(other.body.data?.status, "verified");
});

test("a bundle holding an unpublished course is neither published nor sold", async () => {
  const ready = await createCourse(flow, { price: 500 });
  const draft = await createCourse(flow, { price: 500, status: "draft" });
  const bundle = (status: string, courses: { id: string }[]) =>
    admin.post<{ id: string }>("/v1/bundles", {
      slug: `guard-${Date.now()}-${Math.floor(Math.random() * 10_000)}`,
      title: "Guarded bundle",
      status,
      price: 800,
      courseIds: courses.map((course) => course.id),
    });

  const refused = await bundle("published", [ready, draft]);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "BUNDLE_COURSE_NOT_PUBLISHED");

  const asDraft = await bundle("draft", [ready, draft]);
  assert.ok(asDraft.status < 300, JSON.stringify(asDraft.body));
  const published = await admin.patch(`/v1/bundles/${asDraft.body.data!.id}`, {
    status: "published",
  });
  assert.equal(published.status, 409, JSON.stringify(published.body));

  // One on sale whose course went back to draft since is not sold.
  const onSale = await bundle("published", [ready]);
  assert.ok(onSale.status < 300, JSON.stringify(onSale.body));
  await flow.database
    .insertInto("course_bundle_items")
    .values({
      id: crypto.randomUUID(),
      bundle_id: onSale.body.data!.id,
      course_id: draft.id,
      created_at: new Date(),
    })
    .execute();
  const buyer = await signedUpLearner(flow, "bundlebuyer");
  const bought = await buyer.client.post("/v1/checkout/orders", {
    items: [{ itemType: "bundle", bundleId: onSale.body.data!.id }],
  });
  assert.equal(bought.status, 409, JSON.stringify(bought.body));
  // Its price can still be changed.
  const repriced = await admin.patch(`/v1/bundles/${onSale.body.data!.id}`, {
    price: 700,
  });
  assert.equal(repriced.status, 200, JSON.stringify(repriced.body));
});
