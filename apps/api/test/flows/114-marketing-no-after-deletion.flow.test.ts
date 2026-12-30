/**
 * Someone who said no to marketing email and is then deleted for good gets
 * none when their address comes back: in a list, or with a new account that
 * leaves a checkout. Who never said no does, and so does who says yes again.
 */
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import type {
  CheckMarketingPeopleResponse,
  MarketingAudiencePreviewResponse,
  MarketingEmail,
  MarketingList,
} from "@veolms/contracts";
import { sql } from "kysely";

import {
  newLearner,
  signedInAdmin,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  checkoutReminderHelpers,
  ok,
} from "./setup/flow-checkout-reminders.ts";
import { createCourse } from "./setup/flow-courses.ts";

const { config } = await import("../../src/config.ts");
const { addEmailSuppression } =
  await import("../../src/modules/notifications/email-suppressions.repository.ts");
const { markerOf } =
  await import("../../src/modules/marketing/marketing-optout-markers.ts");

const flow = await startFlowApp();
const db = flow.database;
const admin = await signedInAdmin(flow);
const { sendAll, abandonCheckout, activateCheckoutReminders } =
  checkoutReminderHelpers(flow, admin);

const messages: string[] = [];
const lists: string[] = [];
// Other tests share this database and look at these tables as a whole.
after(async () => {
  await sql`delete from marketing_emails where id = any(${messages}::uuid[])
    or automation_key = 'checkout_reminder'`.execute(db);
  await sql`delete from marketing_lists where id = any(${lists}::uuid[])`.execute(
    db,
  );
  await sql`delete from marketing_optout_markers`.execute(db);
  await sql`delete from email_suppressions where source = 'flow-114'`.execute(
    db,
  );
  await flow.close();
});

const reminders = await activateCheckoutReminders({ quietHours: false });
const course = await createCourse(flow, { pricing: "paid" });

interface Person {
  email: string;
  client: FlowClient;
  userId: string;
  username: string;
}

/** A new account with this address, as anyone makes one. */
async function signUp(email: string): Promise<Person> {
  // The codes of the earlier account with this address are used up.
  await db.deleteFrom("otp_codes").where("identifier", "=", email).execute();
  const learner = { ...newLearner("no"), email };
  const client = flow.visitor();
  const made = await client.signUp(learner);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return {
    email,
    client,
    userId: made.body.data!.user.id,
    username: learner.username,
  };
}

async function deleteForGood(person: Person) {
  const answer = await admin.post(`/v1/students/${person.username}/delete`, {
    studentId: person.userId,
    confirmUsername: person.username,
  });
  assert.equal(answer.status, 204, JSON.stringify(answer.body));
}

const choose = async (person: Person, enabled: boolean) =>
  ok(
    await person.client.put("/v1/notification-preferences", {
      preferences: [
        { notificationType: "marketing.email", channel: "email", enabled },
      ],
    }),
  );

async function importList(email: string): Promise<string> {
  const list = ok<MarketingList>(
    await admin.post("/v1/marketing/lists", {
      name: `Again ${randomUUID().slice(0, 8)}`,
      source: "csv",
      agreed: true,
      people: [{ name: "Back again", email }],
    }),
  );
  lists.push(list.id);
  return list.id;
}

/** What staff see before they save the address in a list. */
const checked = async (email: string) =>
  ok<CheckMarketingPeopleResponse>(
    await admin.post("/v1/marketing/lists/check", {
      people: [{ name: "Back again", email }],
    }),
  ).rows;

/** Someone who always gets it: a campaign for nobody can't be sent. */
const other = await signUp(`other-${randomUUID()}@again.test`);

async function campaignTo(audience: {
  userIds?: string[];
  listIds?: string[];
}): Promise<string> {
  const email = ok<MarketingEmail>(
    await admin.post("/v1/marketing/emails", {
      name: "Offer",
      description: "",
      template: "launch",
      audience: {
        segment: { type: "none" },
        excludeCourseIds: [],
        ...audience,
        userIds: [other.userId, ...(audience.userIds ?? [])],
      },
    }),
  );
  messages.push(email.id);
  ok(
    await admin.patch(`/v1/marketing/emails/${email.id}`, { subject: "Offer" }),
  );
  ok(
    await admin.post(`/v1/marketing/emails/${email.id}/schedule`, {
      sendAt: null,
    }),
  );
  return email.id;
}

/** Marketing sent to an address so far: only that has such a link. */
const sentTo = (email: string) =>
  flow.email.sent.filter(
    (mail) =>
      mail.to === email && /\/v1\/email\/unsubscribe\/\S+\?m=/u.test(mail.text),
  );

const outcomeOf = async (emailId: string, email: string) =>
  (
    await sql<{ status: string; last_error: string | null }>`
      select status, last_error from marketing_email_recipients
      where email_id = ${emailId}::uuid and email = ${email}`.execute(db)
  ).rows;

const markers = async (email: string) =>
  (
    await sql<{ email_hash: string }>`select email_hash
      from marketing_optout_markers
      where email_hash = ${markerOf(sql`${email}::text`)}`.execute(db)
  ).rows.length;

const address = (name: string) => `${name}-${randomUUID()}@again.test`;
const listOf = (id: string) => ({ listIds: [id] });

/** Comes back in a list and with an account; how many of the two were mailed. */
async function comesBack(email: string) {
  const rows = await checked(email);
  const before = sentTo(email).length;
  await campaignTo(listOf(await importList(email)));
  await sendAll();
  const toList = sentTo(email).length - before;

  const person = await signUp(email);
  await abandonCheckout(person.client, course, { createdHoursAgo: 3 });
  await sendAll();
  await campaignTo({ userIds: [person.userId] });
  await sendAll();
  const toAccount = sentTo(email).length - before - toList;
  return { rows, toList, toAccount, person };
}

const waysToSayNo: Record<string, (email: string) => Promise<Person>> = {
  "in their settings": async (email) => {
    const person = await signUp(email);
    await choose(person, false);
    return person;
  },
  "by the link in an email, before they had an account": async (email) => {
    await campaignTo(listOf(await importList(email)));
    await sendAll();
    const stop = sentTo(email)[0]!
      .text.match(/\/v1\/email\/unsubscribe\/[^"\s]+/u)![0]
      .replaceAll("&amp;", "&");
    assert.equal((await flow.visitor().post(stop)).status, 200);
    return signUp(email);
  },
  "by the link in an email to their account": async (email) => {
    const person = await signUp(email);
    await campaignTo({ userIds: [person.userId] });
    await sendAll();
    const stop = sentTo(email)[0]!
      .text.match(/\/v1\/email\/unsubscribe\/[^"\s]+/u)![0]
      .replaceAll("&amp;", "&");
    assert.equal((await flow.visitor().post(stop)).status, 200);
    return person;
  },
  "with a complaint": async (email) => {
    const person = await signUp(email);
    await addEmailSuppression(db, {
      email,
      reason: "complaint",
      source: "flow-114",
    });
    return person;
  },
};

for (const [way, sayNo] of Object.entries(waysToSayNo)) {
  test(`who said no ${way} gets nothing after a deletion`, async () => {
    const email = address("no");
    await deleteForGood(await sayNo(email));
    assert.equal(await markers(email), 1);
    const back = await comesBack(email);
    // As anyone who unsubscribed: nothing tells that an account was deleted.
    assert.deepEqual(back.rows, [
      { index: 0, ready: true, notes: ["unsubscribed"] },
    ]);
    assert.equal(back.toList, 0);
    assert.equal(back.toAccount, 0, "no campaign and no checkout reminder");
    assert.deepEqual(await outcomeOf(reminders, email), [], "nor one queued");

    // Again, without a word about it this time: the no still counts.
    await deleteForGood(back.person);
    assert.equal(await markers(email), 1);

    // A clear yes in the settings of a new account wins, as over any no.
    const now = await signUp(email);
    await choose(now, true);
    await abandonCheckout(now.client, course, {
      createdHoursAgo: 3,
    });
    const before = sentTo(email).length;
    await sendAll();
    assert.equal(sentTo(email).length - before, 1, "the checkout reminder");
    await campaignTo({ userIds: [now.userId] });
    await sendAll();
    assert.equal(sentTo(email).length - before, 2, "and the campaign");

    // Their last word before this deletion was yes.
    await deleteForGood(now);
    assert.equal(await markers(email), 0);
  });
}

test("who never said no leaves nothing behind and is written to again, and a bounce is not a no", async () => {
  for (const bounced of [false, true]) {
    const email = address("fine");
    const person = await signUp(email);
    if (bounced) {
      await addEmailSuppression(db, {
        email,
        reason: "hard_bounce",
        source: "flow-114",
      });
    }
    await deleteForGood(person);
    assert.equal(await markers(email), 0);
    const back = await comesBack(email);
    assert.deepEqual(back.rows, [], "nothing to say about this address");
    assert.equal(back.toList, 1);
    assert.equal(back.toAccount, 2, "the reminder and the campaign");
  }
});

test("a copy that was already queued, and a list from before, are stopped when it is sent", async () => {
  const email = address("queued");
  // As if both had been saved just before the account was deleted.
  const listId = await importList(email);
  const emailId = await campaignTo(listOf(listId));
  assert.deepEqual(await outcomeOf(emailId, email), [
    { status: "pending", last_error: null },
  ]);
  await sql`insert into marketing_optout_markers (email_hash)
    values (${markerOf(sql`${email}::text`)})`.execute(db);
  await sendAll();
  assert.deepEqual(await outcomeOf(emailId, email), [
    { status: "skipped", last_error: "Unsubscribed" },
  ]);
  assert.equal(sentTo(email).length, 0);
  const seen = ok<MarketingAudiencePreviewResponse>(
    await admin.post("/v1/marketing/audience/preview", {
      audience: {
        segment: { type: "none" },
        excludeCourseIds: [],
        ...listOf(listId),
      },
    }),
  );
  assert.deepEqual(seen.leftOut, [{ reason: "unsubscribed", count: 1 }]);
});

test("a queued checkout reminder is stopped too", async () => {
  const email = address("reminder");
  const person = await signUp(email);
  const orderId = await abandonCheckout(person.client, course, {
    createdHoursAgo: 3,
  });
  await sql`insert into marketing_email_recipients
      (email_id, user_id, email, course_id, order_id, step, due_at)
    values (${reminders}::uuid, ${person.userId}::uuid, ${email},
      ${course.id}::uuid, ${orderId}::uuid, 1, now())`.execute(db);
  await sql`insert into marketing_optout_markers (email_hash)
    values (${markerOf(sql`${email}::text`)})`.execute(db);
  await sendAll();
  assert.equal(sentTo(email).length, 0);
  assert.equal((await outcomeOf(reminders, email))[0]?.status, "skipped");
});

test("the marker is a real HMAC-SHA256 with a key of its own, whatever the spelling", async () => {
  const key = crypto
    .createHmac("sha256", config.SESSION_SECRET)
    .update("marketing-optout-marker")
    .digest();
  const expected = crypto
    .createHmac("sha256", key)
    .update("someone@again.test")
    .digest("hex");
  const row = await sql<{ made: string }>`
    select ${markerOf(sql`${"  SomeOne@Again.test "}::text`)} as made`.execute(
    db,
  );
  assert.equal(row.rows[0]!.made, expected);
});
