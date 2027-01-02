/**
 * Staff delete a learner for good. Nothing in the database names them any
 * more, their payments stay without a name, nobody else loses anything, and
 * the accounts whose deletion would take others' work with it are refused.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { sql } from "kysely";

import type { StudentDeletionPreview } from "@veolms/contracts";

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
import { SURPLUS_CAPTURE_ERROR_CODE } from "../../src/modules/commerce/payments/surplus-payment.ts";
import {
  invoicePdfKey,
  saveInvoicePdfKey,
} from "../../src/modules/commerce/invoices/invoice.repository.ts";
import { removeFilesOfDeletedAccounts } from "../../src/modules/account-closing/account-deletion-files.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
test.after(() => flow.close());
const db = flow.database;

const adminId = (
  await db
    .selectFrom("users")
    .select("id")
    .where("email", "=", FLOW_ADMIN.email.toLowerCase())
    .executeTakeFirstOrThrow()
).id;

async function preview(username: string, client = admin) {
  return client.get<StudentDeletionPreview>(
    `/v1/students/${username}/deletion`,
  );
}

async function remove(
  person: { learner: { username: string }; userId: string },
  { client = admin, typed = person.learner.username } = {},
) {
  return client.post<undefined>(
    `/v1/students/${person.learner.username}/delete`,
    { studentId: person.userId, confirmUsername: typed },
  );
}

const refusal = (response: { body: unknown }) =>
  (response.body as { error?: { code?: string } }).error?.code;

async function exists(userId: string) {
  const row = await db
    .selectFrom("users")
    .select("id")
    .where("id", "=", userId)
    .executeTakeFirst();
  return Boolean(row);
}

/** Every table whose rows contain one of these words, anywhere. */
async function tablesHolding(words: string[]): Promise<string[]> {
  const tables = await sql<{ name: string }>`
    select table_name as name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
  `.execute(db);
  const found: string[] = [];
  for (const { name } of tables.rows) {
    const hit = await sql<{ row: string }>`
      select left(t::text, 400) as row from ${sql.table(name)} t
      where t::text ilike any(${words.map((word) => `%${word}%`)}::text[])
      limit 1
    `.execute(db);
    if (hit.rows[0]) found.push(`${name}: ${hit.rows[0].row}`);
  }
  return found;
}

async function buy(
  client: FlowClient,
  course: FlowCourse,
  emi?: { number: number },
) {
  const response = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
    ...(emi ? { emi } : {}),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const { order, gateway } = response.body.data!;
  const paid = flow.gateway.pay(gateway.gatewayOrderId);
  const body = JSON.stringify({
    event: "payment.captured",
    gatewayPaymentId: paid.gatewayPaymentId,
  });
  await flow.visitor().request("POST", "/v1/webhooks/razorpay", body, {
    "x-razorpay-signature": flow.gateway.webhookSignatureFor(body),
    "x-razorpay-event-id": `evt_${paid.gatewayPaymentId}_captured`,
  });
  const deadline = Date.now() + 10_000;
  while (!(await myCourseIds(client)).includes(course.id)) {
    assert.ok(Date.now() < deadline, "the payment was not processed");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { orderId: order.id, gatewayPaymentId: paid.gatewayPaymentId };
}

async function insertThread(
  course: FlowCourse,
  userId: string,
  content: string,
) {
  const id = crypto.randomUUID();
  const { id: academyId } = await db
    .selectFrom("academy")
    .select("id")
    .executeTakeFirstOrThrow();
  await sql`
    insert into learning_threads
      (id, academy_id, course_id, user_id, kind, title, content, plain_text)
    values (${id}, ${academyId}, ${course.id}, ${userId}, 'question',
      ${content}, ${content}, ${content})
  `.execute(db);
  return id;
}

async function insertReply(
  threadId: string,
  userId: string,
  content: string,
  parent: string | null = null,
) {
  const id = crypto.randomUUID();
  await sql`
    insert into learning_replies
      (id, thread_id, parent_reply_id, user_id, content, plain_text)
    values (${id}, ${threadId}, ${parent}, ${userId}, ${content}, ${content})
  `.execute(db);
  await sql`update learning_threads set replies_count = replies_count + 1
    where id = ${threadId}`.execute(db);
  return id;
}

async function insertMessage(
  roomId: string,
  senderId: string,
  body: string,
  extra: { mentions?: string[]; attachments?: unknown[] } = {},
) {
  const result = await sql<{ seq: string; id: string }>`
    with room as (
      update chat_rooms set last_seq = last_seq + 1,
        last_event_seq = last_event_seq + 1
      where id = ${roomId} returning last_seq, last_event_seq
    )
    insert into chat_messages
      (room_id, seq, id, version_seq, sender_id, body, mentions, attachments)
    select ${roomId}, last_seq, gen_random_uuid(), last_event_seq, ${senderId},
      ${body}, ${extra.mentions ?? []}::uuid[],
      ${JSON.stringify(extra.attachments ?? [])}::jsonb
    from room returning seq, id
  `.execute(db);
  return result.rows[0]!;
}

async function openDirect(client: FlowClient, userId: string) {
  const opened = await client.post<{ id?: string; room?: { id: string } }>(
    "/v1/chat/direct",
    { userId },
  );
  assert.ok(opened.status < 300, JSON.stringify(opened.body));
  return (opened.body.data!.room?.id ?? opened.body.data!.id)!;
}

test("everything of the learner goes, their payment stays without a name, and others keep theirs", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const maya = await signedUpLearner(flow, "erased");
  const ravi = await signedUpLearner(flow, "stays");
  const email = maya.learner.email.toLowerCase();
  const { userId, learner } = maya;
  const name = `Maya Unmistakable ${Date.now()}`;
  const digits = `9198${String(Date.now()).slice(-8)}`;
  const phone = `+${digits}`;
  await db
    .updateTable("users")
    .set({
      display_name: name,
      phone_no: phone,
      phone_verified_at: new Date(),
      bio: "Secret bio",
    })
    .where("id", "=", userId)
    .execute();
  const { orderId, gatewayPaymentId } = await buy(maya.client, course);
  await enrollForFree(
    ravi.client,
    await createCourse(flow, { pricing: "free" }),
  );
  const personal = {
    id: gatewayPaymentId,
    amount: 100_000,
    email,
    contact: phone,
    vpa: `${learner.username}@upi`,
    notes: { address: "Secret street 1" },
  };
  await sql`
    update payment_attempts set raw_payload = ${JSON.stringify(personal)}::jsonb
    where payment_id in (select id from payments where order_id = ${orderId})
  `.execute(db);
  await sql`
    update payments set payment_method = ${JSON.stringify({ method: "upi", vpa: personal.vpa })}::jsonb
    where order_id = ${orderId}
  `.execute(db);
  await sql`
    insert into webhook_events (id, provider, event_id, event_type, payload, processed_at)
    values (gen_random_uuid(), 'razorpay', ${crypto.randomUUID()}, 'payment.captured',
      ${JSON.stringify({ payload: { payment: { entity: personal } } })}::jsonb, now())
  `.execute(db);
  await sql`
    update orders set gstin = '29ABCDE1234F1Z5',
      invoice_pdf_key = ${`protected/invoices/${orderId}.pdf`}
    where id = ${orderId}
  `.execute(db);

  // Discussions: answered by Ravi, not answered, and a reply between two.
  const answered = await insertThread(course, userId, "Secret question");
  const answer = await insertReply(
    answered,
    ravi.userId,
    `Try again @${learner.username}, or ask @${learner.username}2`,
  );
  const alone = await insertThread(course, userId, "Secret and lonely");
  await insertReply(alone, userId, "Secret afterthought");
  const raviThread = await insertThread(course, ravi.userId, "Ravi's question");
  const middle = await insertReply(raviThread, userId, "Secret middle");
  const below = await insertReply(raviThread, ravi.userId, "Below", middle);
  const accepted = await insertReply(raviThread, userId, "Secret answer");
  await sql`update learning_threads set accepted_answer_id = ${accepted}
    where id = ${raviThread}`.execute(db);
  await sql`insert into learning_likes (id, user_id, target_type, target_id)
    values (gen_random_uuid(), ${userId}, 'thread', ${raviThread})`.execute(db);
  await sql`update learning_threads set likes_count = 1 where id = ${raviThread}`.execute(
    db,
  );
  await sql`insert into learning_mentions (id, source_type, source_id, mentioned_user_id)
    values (gen_random_uuid(), 'reply', ${answer}, ${userId})`.execute(db);
  const discussionFile = `protected/discussion-uploads/${userId}/${crypto.randomUUID()}.png`;
  await sql`
    insert into learning_attachments
      (id, owner_id, target_type, target_id, kind, storage_key, file_name, file_url, mime_type, file_size, status)
    values (gen_random_uuid(), ${userId}, 'thread', ${answered}, 'image',
      ${discussionFile}, 'secret.png', '/x', 'image/png', 10, 'ready')
  `.execute(db);

  // A private chat with Ravi, a file Ravi forwarded on, one nobody uses.
  const room = await openDirect(admin, userId);
  await sql`insert into chat_members (room_id, user_id) values (${room}, ${ravi.userId})
    on conflict do nothing`.execute(db);
  const secret = await insertMessage(room, userId, "Secret message", {
    attachments: [{ id: crypto.randomUUID(), name: "secret.png" }],
  });
  const spoken = await insertMessage(
    room,
    ravi.userId,
    `Hello @${name} and @${learner.username}`,
    { mentions: [userId] },
  );
  // One Ravi has not sent yet: it is to go out later. A server has just taken
  // it, with the name still in it.
  const waiting = await sql<{ id: string }>`
    insert into chat_scheduled_messages
      (sender_id, room_id, client_id, body, mentions, send_at, next_try_at,
       claim_token, claimed_until)
    values (${ravi.userId}, ${room}, gen_random_uuid(),
      ${`Tomorrow @${name} and @${learner.username}`}, ${[userId]}::uuid[],
      now() + interval '1 day', now() + interval '1 day',
      gen_random_uuid(), now() + interval '2 minutes')
    returning id`.execute(db);
  const ownFile = `protected/chat/${crypto.randomUUID()}/secret.png`;
  const sharedFile = `protected/chat/${crypto.randomUUID()}/shared.png`;
  for (const [owner, key] of [
    [userId, ownFile],
    [userId, sharedFile],
    [ravi.userId, sharedFile],
  ]) {
    await sql`
      insert into chat_uploads
        (id, owner_id, room_id, kind, mime_type, file_name, size_bytes, storage_key, status, message_seq)
      values (gen_random_uuid(), ${owner}, ${room}, 'image', 'image/png',
        'a.png', 10, ${key}, 'attached', ${secret.seq})
    `.execute(db);
  }
  await sql`
    insert into chat_reports (id, room_id, seq, reported_user_id, reporter_id, reason, details, snapshot)
    values (gen_random_uuid(), ${room}, ${spoken.seq}, ${ravi.userId}, ${userId}, 'other', 'Secret detail',
      ${JSON.stringify({ senderName: "Ravi", body: "Hi", context: [{ seq: secret.seq, senderName: name, body: "Secret message" }] })}::jsonb)
  `.execute(db);

  // Support: one the team answered, one it did not.
  const tickets = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [index, id] of tickets.entries()) {
    await sql`
      insert into support_tickets
        (id, user_id, kind, category, status, title, content, plain_text, technical)
      values (${id}, ${userId},
        'problem', 'other', 'open', 'Secret title', 'Secret text', 'Secret text',
        ${JSON.stringify({ email })}::jsonb)
    `.execute(db);
    await sql`insert into support_messages (id, ticket_id, author_id, author_role, content, plain_text)
      values (gen_random_uuid(), ${id}, ${userId}, 'user', 'Secret line', 'Secret line')`.execute(
      db,
    );
    if (index === 0) {
      await sql`insert into support_messages (id, ticket_id, author_id, author_role, content, plain_text)
        values (gen_random_uuid(), ${id}, ${adminId}, 'staff', 'Team answer', 'Team answer')`.execute(
        db,
      );
    }
  }

  // Lists, logs and records kept by email, number, or an id with no key.
  await sql`insert into whatsapp_contacts (phone_no, user_id, profile_name) values (${phone}, ${userId}, ${name})`.execute(
    db,
  );
  await sql`insert into whatsapp_messages (direction, phone_no, kind, status, body)
    values ('incoming', ${phone}, 'service', 'received', 'Secret WhatsApp')`.execute(
    db,
  );
  await sql`insert into whatsapp_webhook_events (payload) values (${JSON.stringify({ from: digits })}::jsonb)`.execute(
    db,
  );
  const [list] = (
    await sql<{
      id: string;
    }>`insert into marketing_lists (name, source, consent_confirmed_at)
      values ('Imported', 'csv', now()) returning id`.execute(db)
  ).rows;
  await sql`insert into marketing_list_people (list_id, name, email) values (${list!.id}, ${name}, ${email})`.execute(
    db,
  );
  await sql`insert into email_suppressions (email, reason, source) values (${email}, 'complaint', 'x')`.execute(
    db,
  );
  await sql`insert into marketing_email_optouts (email) values (${email})`.execute(
    db,
  );
  await sql`insert into team_invitations (id, email, kind, expires_at)
    values (gen_random_uuid(), ${email}, 'preapproved', now())`.execute(db);
  await sql`insert into outgoing_webhook_events (event_type, dedupe_key, endpoint_ids, user_id, facts, body)
    values ('user.registered', ${crypto.randomUUID()}, '{}', ${userId}, '{}', ${name})`.execute(
    db,
  );
  await sql`insert into learner_codes (staff_id, learner_id, code) values (${adminId}, ${userId}, 'L1')`.execute(
    db,
  );
  await sql`insert into site_visits (visitor_id, user_id, channel, landing_path)
    values (gen_random_uuid(), ${userId}, 'direct', '/')`.execute(db);
  await sql`
    insert into certificates (id, public_code, user_id, course_id, recipient_name, course_title,
      academy_name, site_origin, template_key, template_version, issued_on, issued_at, rule_snapshot)
    values (gen_random_uuid(), ${crypto.randomBytes(10).toString("hex").toUpperCase()}, ${userId},
      ${course.id}, ${name}, 'C', 'A', 'x', 'x', 1, now(), now(), '{}')
  `.execute(db);
  // What others were told about them.
  const eventId = crypto.randomUUID();
  await sql`insert into outbox_events (id, event_type, payload, dedupe_key, status)
    values (${eventId}, 'discussion.reply_created', ${JSON.stringify({ recipientUserId: ravi.userId, actorName: name })}::jsonb,
      ${`discussion.reply_created:${middle}:${ravi.userId}`}, 'processed')`.execute(
    db,
  );
  for (const [source, link] of [
    [eventId, null],
    [crypto.randomUUID(), `/courses/x?comment=${answered}`],
    [crypto.randomUUID(), `/chat/${room}?seq=${secret.seq}`],
  ]) {
    await sql`insert into notifications (id, source_event_id, recipient_user_id, type, category, title, body, deep_link)
      values (gen_random_uuid(), ${source}, ${ravi.userId}, 'discussion.reply_created', 'social', ${`${name} replied`}, 'x', ${link})`.execute(
      db,
    );
  }
  const raviNotice = crypto.randomUUID();
  await sql`insert into notifications (id, source_event_id, recipient_user_id, type, category, title, body, deep_link)
    values (${raviNotice}, gen_random_uuid(), ${ravi.userId}, 'discussion.reply_created', 'social', 'Someone else', 'x', ${`/courses/x?comment=${raviThread}`})`.execute(
    db,
  );

  const shown = await preview(learner.username);
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  assert.deepEqual(
    { ...shown.body.data!, files: shown.body.data!.files },
    {
      studentId: userId,
      username: learner.username,
      courses: 1,
      certificates: 1,
      posts: 5,
      notes: 0,
      messages: 1,
      tickets: 2,
      files: 3,
      orders: 1,
    },
  );

  const removed = await remove(maya);
  assert.equal(removed.status, 204, JSON.stringify(removed.body));

  // Nobody can tell who it was. (Append-only AI logs may keep a bare id.)
  assert.deepEqual(
    await tablesHolding([
      email,
      learner.username + '"',
      `@${learner.username} `,
      `@${learner.username},`,
      name,
      digits,
      userId,
      "Secret",
      "29ABCDE1234F1Z5",
    ]).then((found) =>
      // The files wait here to be removed.
      found.filter((row) => !row.startsWith("account_deletion_files")),
    ),
    [],
  );
  // Other tests share this database and count every marketing list.
  await sql`delete from marketing_lists where id = ${list!.id}`.execute(db);

  // The payment stays.
  const order = await db
    .selectFrom("orders as o")
    .innerJoin("users as u", "u.id", "o.user_id")
    .innerJoin("payments as p", "p.order_id", "o.id")
    .select([
      "o.status",
      "o.total_amount",
      "o.currency",
      "u.display_name",
      "u.email",
      "u.is_deleted",
      "p.gateway_payment_id",
      "p.payment_method",
      "u.id as keeper",
    ])
    .where("o.id", "=", orderId)
    .executeTakeFirstOrThrow();
  assert.equal(order.status, "paid");
  assert.ok(order.total_amount > 0);
  assert.equal(order.display_name, "Deleted user");
  assert.equal(order.email, null);
  assert.equal(order.is_deleted, true);
  assert.equal(order.gateway_payment_id, gatewayPaymentId);
  assert.deepEqual(order.payment_method, { method: "upi" });

  // Others keep every word of theirs.
  const threads = await db
    .selectFrom("learning_threads")
    .select(["id", "content", "user_id", "replies_count", "likes_count"])
    .where("course_id", "=", course.id)
    .execute();
  const byId = new Map(threads.map((row) => [row.id, row]));
  assert.equal(byId.has(alone), false);
  assert.match(byId.get(answered)!.content, /removed/u);
  assert.notEqual(
    byId.get(answered)!.user_id,
    order.keeper,
    "posts must not lead to the payments",
  );
  assert.equal(byId.get(raviThread)!.content, "Ravi's question");
  assert.equal(byId.get(raviThread)!.replies_count, 2);
  assert.equal(byId.get(raviThread)!.likes_count, 0);
  const replies = await db
    .selectFrom("learning_replies")
    .select(["id", "content"])
    .where("id", "in", [answer, below, middle, accepted])
    .execute();
  const replyText = new Map(replies.map((row) => [row.id, row.content]));
  assert.equal(
    replyText.get(answer),
    `Try again @deleted-user, or ask @${learner.username}2`,
  );
  assert.equal(replyText.get(below), "Below");
  assert.match(replyText.get(middle)!, /removed/u);
  assert.equal(replyText.has(accepted), false);
  const messages = await db
    .selectFrom("chat_messages")
    .select(["seq", "body", "sender_id", "deleted_at"])
    .where("room_id", "=", room)
    .orderBy("seq")
    .execute();
  const line = (seq: string) =>
    messages.find((row) => String(row.seq) === String(seq))!;
  assert.equal(line(secret.seq).body, "");
  assert.ok(line(secret.seq).deleted_at);
  assert.equal(line(spoken.seq).body, "Hello @Deleted user and @Deleted user");
  assert.equal(line(spoken.seq).sender_id, ravi.userId);
  const later = await db
    .selectFrom("chat_scheduled_messages")
    .select(["body", "mentions", "claim_token", "claimed_until"])
    .where("id", "=", waiting.rows[0]!.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(later, {
    body: "Tomorrow @Deleted user and @Deleted user",
    mentions: [],
    // Taken from that server, or its copy would still go out with the name.
    claim_token: null,
    claimed_until: null,
  });
  const support = await sql<{ ticket_id: string; content: string }>`
    select ticket_id, content from support_messages
    where ticket_id = any(${tickets}::uuid[]) order by content
  `.execute(db);
  assert.deepEqual(support.rows, [
    { ticket_id: tickets[0], content: "" },
    { ticket_id: tickets[0], content: "Team answer" },
  ]);
  const notices = await db
    .selectFrom("notifications")
    .select("id")
    .where("recipient_user_id", "=", ravi.userId)
    .where("type", "=", "discussion.reply_created")
    .execute();
  assert.deepEqual(
    notices.map((row) => row.id),
    [raviNotice],
  );

  // Only files nobody else uses wait to be removed.
  const files = await db
    .selectFrom("account_deletion_files")
    .select("storage_key")
    .execute();
  const keys = new Set(files.map((row) => row.storage_key));
  for (const key of [
    discussionFile,
    ownFile,
    `protected/invoices/${orderId}.pdf`,
    `public/avatars/${userId}`,
  ]) {
    assert.ok(keys.has(key), key);
  }
  assert.equal(keys.has(sharedFile), false);

  // The audit says who did it and how much, and no more.
  const audit = await db
    .selectFrom("staff_audit_events")
    .select(["actor_user_id", "details"])
    .where("action", "=", "student.deleted")
    .orderBy("created_at", "desc")
    .executeTakeFirstOrThrow();
  assert.equal(audit.actor_user_id, adminId);
  assert.equal((audit.details as { posts: number }).posts, 5);

  // Lists show no "Deleted user", and the email is free and empty again.
  const search = await admin.get<{ students: unknown[] }>(
    "/v1/students?search=Deleted%20user&status=deactivated",
  );
  assert.deepEqual(search.body.data!.students, []);
  const again = flow.visitor();
  const signedUp = await again.signUp({
    ...learner,
    username: `${learner.username}x`.slice(0, 30),
  });
  assert.ok(signedUp.status < 300, JSON.stringify(signedUp.body));
  assert.deepEqual(await myCourseIds(again), []);
  assert.equal((await remove(maya)).status, 404);
});

test("a learner paying by EMI is deleted, and the plan moves with the payments", async () => {
  const course = await createCourse(flow, {
    price: 3000,
    lessons: [{ section: 1 }, { section: 2 }, { section: 3 }],
  });
  const person = await signedUpLearner(flow, "emi_leaver");
  const { orderId } = await buy(person.client, course, { number: 1 });

  const removed = await remove(person);

  assert.equal(removed.status, 204, JSON.stringify(removed.body));
  const { rows } = await sql<{ plan: string; buyer: string }>`
    select plan.user_id as plan, o.user_id as buyer
    from orders o join emi_plans plan on plan.id = o.emi_plan_id
    where o.id = ${orderId}`.execute(db);
  assert.equal(rows[0]?.plan, rows[0]?.buyer);
  assert.notEqual(rows[0]?.plan, person.userId);
});

test("only who may, only with the right username typed, and never the wrong person", async () => {
  const person = await signedUpLearner(flow, "typed");
  const other = await signedUpLearner(flow, "bystander");
  assert.equal((await remove(person, { client: other.client })).status, 403);
  assert.equal(
    (await preview(person.learner.username, other.client)).status,
    403,
  );
  assert.equal((await remove(person, { client: flow.visitor() })).status, 401);
  const wrong = await remove(person, { typed: "somebody" });
  assert.equal(wrong.status, 409);
  assert.equal(refusal(wrong), "USERNAME_DOES_NOT_MATCH");
  // The name now belongs to someone else than the window showed.
  const swapped = await remove({
    learner: person.learner,
    userId: other.userId,
  });
  assert.equal(swapped.status, 404);
  assert.equal(await exists(person.userId), true);
  assert.equal(await exists(other.userId), true);
});

test("the team, and everyone whose courses, questions, files or workshops would go too, is refused", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { id: academyId } = await db
    .selectFrom("academy")
    .select("id")
    .executeTakeFirstOrThrow();
  const label = `owned-${Date.now()}`;
  const owned: Record<string, (userId: string) => ReturnType<typeof sql>> = {
    courses: (id) =>
      sql`update courses set creator_id = ${id} where id = ${course.id}`,
    coding_exercises: (id) => sql`
      insert into coding_exercises (id, academy_id, course_id, creator_id, title, kind)
      values (gen_random_uuid(), ${academyId}, ${course.id}, ${id}, ${label}, 'function')`,
    quizzes: (id) => sql`
      insert into quizzes (id, academy_id, creator_id, title)
      values (gen_random_uuid(), ${academyId}, ${id}, ${label})`,
    media_assets: (id) => sql`
      insert into media_assets (id, owner_id, type, storage_provider, storage_key,
        original_filename, mime_type, size_bytes, status)
      values (gen_random_uuid(), ${id}, 'image', 's3', ${label}, 'a', 'image/png', 1, 'ready')`,
    workshops: (id) => sql`
      insert into workshops (id, slug, title, host_user_id, created_by)
      values (gen_random_uuid(), ${label}, ${label}, ${id}, ${adminId})`,
  };
  for (const [table, give] of Object.entries(owned)) {
    const person = await signedUpLearner(flow, "owner");
    const count = async () =>
      (
        await sql<{
          n: string;
        }>`select count(*) as n from ${sql.table(table)}`.execute(db)
      ).rows[0]!.n;
    await give(person.userId).execute(db);
    const before = await count();
    const answer = await remove(person);
    assert.equal(answer.status, 409, table);
    assert.equal(refusal(answer), "ACCOUNT_OWNS_CONTENT", table);
    assert.equal(await exists(person.userId), true);
    assert.equal(await count(), before, table);
  }

  const helper = await signedUpLearner(flow, "helper");
  await sql`insert into user_roles (user_id, role_id)
    select ${helper.userId}, id from roles where name = 'admin'`.execute(db);
  const answer = await remove(helper);
  assert.equal(answer.status, 409);
  assert.equal(refusal(answer), "ACCOUNT_ON_TEAM");
});

test("an open payment or refund is settled first", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const paying = await signedUpLearner(flow, "paying");
  const started = await paying.client.post("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
  });
  assert.equal(started.status, 200);
  assert.equal(refusal(await remove(paying)), "ACCOUNT_HAS_OPEN_PAYMENT");

  const refunded = await signedUpLearner(flow, "refunding");
  const { orderId } = await buy(refunded.client, course);
  await sql`insert into refund_requests (id, order_id, user_id, reason)
    values (gen_random_uuid(), ${orderId}, ${refunded.userId}, 'x')`.execute(
    db,
  );
  assert.equal(refusal(await remove(refunded)), "ACCOUNT_HAS_OPEN_PAYMENT");
  await sql`update refund_requests set status = 'rejected' where order_id = ${orderId}`.execute(
    db,
  );
  assert.equal((await remove(refunded)).status, 204);
});

test("money that still has to be returned is returned first", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const person = await signedUpLearner(flow, "owed");
  const { orderId } = await buy(person.client, course);
  await sql`update payments set error_code = ${SURPLUS_CAPTURE_ERROR_CODE}
    where order_id = ${orderId}`.execute(db);
  assert.equal(refusal(await remove(person)), "ACCOUNT_HAS_OPEN_PAYMENT");
  await sql`update payments set error_code = null where order_id = ${orderId}`.execute(
    db,
  );
  assert.equal((await remove(person)).status, 204);
});

test("a refund being written down at that moment is waited for, and an invoice made meanwhile is not kept", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const person = await signedUpLearner(flow, "refundrace");
  const { orderId } = await buy(person.client, course);
  let deleting: ReturnType<typeof remove> | undefined;
  await db.transaction().execute(async (trx) => {
    await sql`select id from orders where id = ${orderId} for update`.execute(
      trx,
    );
    deleting = remove(person);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await sql`insert into refunds
        (id, order_id, payment_id, amount, currency, status, created_by)
      select gen_random_uuid(), order_id, id, amount, currency, 'pending', ${adminId}
      from payments where order_id = ${orderId}`.execute(trx);
  });
  assert.equal(refusal(await deleting!), "ACCOUNT_HAS_OPEN_PAYMENT");

  await sql`update refunds set status = 'failed' where order_id = ${orderId}`.execute(
    db,
  );
  assert.equal((await remove(person)).status, 204);
  // The order as it was read before the deletion.
  const before = { id: orderId, user_id: person.userId };
  assert.equal(await saveInvoicePdfKey(db, before, "with-their-name"), false);
  const removing = await db
    .selectFrom("account_deletion_files")
    .select("id")
    .where("storage_key", "=", invoicePdfKey(orderId))
    .execute();
  assert.equal(removing.length, 1);
});

test("others in the same WhatsApp delivery keep their messages, and a waiting push loses the name", async () => {
  const person = await signedUpLearner(flow, "delivered");
  const digits = `9196${String(Date.now()).slice(-8)}`;
  const other = `9195${String(Date.now()).slice(-8)}`;
  await db
    .updateTable("users")
    .set({
      phone_no: `+${digits}`,
      phone_verified_at: new Date(),
      display_name: "Zubeida Quill",
    })
    .where("id", "=", person.userId)
    .execute();
  const theirs = {
    id: "wamid.2",
    from: other,
    text: { body: `Ask ${digits}` },
  };
  const delivery = (messages: { from: string }[]) => ({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "1",
        changes: [
          {
            field: "messages",
            value: {
              contacts: messages.map(({ from }) => ({ wa_id: from })),
              messages,
            },
          },
        ],
      },
    ],
  });
  const own = { id: "wamid.1", from: digits, text: { body: "Hello" } };
  // Marked as worked off, so the running worker leaves them alone.
  const rows = await sql<{ id: string }>`
    insert into whatsapp_webhook_events (payload, processed_at) values
      (${JSON.stringify(delivery([own, theirs]))}::jsonb, now()),
      (${JSON.stringify(delivery([own]))}::jsonb, now())
    returning id::text`.execute(db);

  const notice = crypto.randomUUID();
  await sql`insert into notifications (id, source_event_id, recipient_user_id, type, category, title, body, deep_link)
    values (${notice}, gen_random_uuid(), ${adminId}, 'chat.platform_restriction', 'system',
      'Muted', 'Zubeida Quill was muted', '/admin/chat/restrictions')`.execute(
    db,
  );
  await sql`insert into push_deliveries (id, user_id, source, notification_id, dedupe_key, payload, expires_at, next_attempt_at)
    values (gen_random_uuid(), ${adminId}, 'notification', ${notice}, ${`notification:${notice}`},
      '{"title":"Muted","body":"Zubeida Quill was muted","v":1}'::jsonb,
      now() + interval '2 hours', now() + interval '1 hour')`.execute(db);

  const gone = await remove(person);
  assert.equal(gone.status, 204, JSON.stringify(gone.body));
  const left = await sql<{ id: string; payload: unknown }>`
    select id::text, payload from whatsapp_webhook_events
    where id::text = any(${rows.rows.map((row) => row.id)}::text[])`.execute(
    db,
  );
  assert.deepEqual(left.rows, [
    { id: rows.rows[0]!.id, payload: delivery([theirs]) },
  ]);
  const push = await sql<{ payload: unknown }>`
    select payload from push_deliveries where notification_id = ${notice}`.execute(
    db,
  );
  assert.deepEqual(push.rows[0]?.payload, {
    title: "Muted",
    body: "Deleted user was muted",
    v: 1,
  });
});

test("a payment message that comes after the deletion does not bring the person back", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const person = await signedUpLearner(flow, "latemail");
  const { gatewayPaymentId } = await buy(person.client, course);
  assert.equal((await remove(person)).status, 204);
  const email = person.learner.email.toLowerCase();
  const eventId = `evt_${crypto.randomUUID()}`;
  const body = JSON.stringify({
    event: "payment.captured",
    gatewayPaymentId,
    email,
    contact: "+919800000001",
  });
  const sent = await flow
    .visitor()
    .request("POST", "/v1/webhooks/razorpay", body, {
      "x-razorpay-signature": flow.gateway.webhookSignatureFor(body),
      "x-razorpay-event-id": eventId,
    });
  assert.equal(sent.status, 200);
  const deadline = Date.now() + 10_000;
  for (;;) {
    const row = await db
      .selectFrom("webhook_events")
      .select(["payload", "processed_at"])
      .where("event_id", "=", eventId)
      .executeTakeFirstOrThrow();
    const text = JSON.stringify(row.payload);
    if (row.processed_at && !text.includes(email)) {
      assert.ok(text.includes(gatewayPaymentId), "the payment stays findable");
      assert.equal(text.includes("9800000001"), false);
      break;
    }
    assert.ok(Date.now() < deadline, `still there: ${text}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
});

test("a number that went to someone else, a name that is a common word, and a group's picture take nothing from others", async () => {
  const before = await signedUpLearner(flow, "hadnumber");
  const now = await signedUpLearner(flow, "hasnumber");
  const phone = `+9197${String(Date.now()).slice(-8)}`;
  const word = `title${Date.now().toString(36)}`;
  await db
    .updateTable("users")
    .set({ phone_no: phone, phone_verified_at: new Date() })
    .where("id", "=", now.userId)
    .execute();
  await db
    .updateTable("users")
    .set({ username: word })
    .where("id", "=", before.userId)
    .execute();
  await sql`insert into whatsapp_contacts (phone_no, user_id, profile_name, marketing_opted_out_at)
    values (${phone}, ${before.userId}, 'Old', now())`.execute(db);
  await sql`insert into whatsapp_messages (direction, phone_no, user_id, kind, status, body)
    values ('incoming', ${phone}, ${now.userId}, 'service', 'received', 'Mine')`.execute(
    db,
  );
  const actions = [
    { [word]: "Rename my course" },
    { status: word },
    { username: word },
    { text: [`@${word}`] },
  ].map((input) => ({ id: crypto.randomUUID(), input }));
  for (const { id, input } of actions) {
    await sql`insert into pending_actions (id, user_id, door, action, input, chat_summary, page_summary, expires_at)
      values (${id}, ${adminId}, 'assistant', 'x', ${JSON.stringify(input)}::jsonb, 'x', 'x', now() + interval '1 hour')`.execute(
      db,
    );
  }
  // A group the learner made, with the picture they gave it.
  const [group] = (
    await sql<{
      id: string;
    }>`insert into chat_rooms (id, kind, title, created_by)
      values (gen_random_uuid(), 'team', 'Group', ${before.userId}) returning id`.execute(
      db,
    )
  ).rows;
  const picture = crypto.randomUUID();
  await sql`insert into chat_uploads (id, owner_id, room_id, kind, mime_type, file_name, size_bytes, storage_key, status)
    values (${picture}, ${before.userId}, ${group!.id}, 'image', 'image/png', 'a.png', 10,
      ${`protected/chat/${picture}/icon.png`}, 'attached')`.execute(db);
  await sql`update chat_rooms set icon_upload_id = ${picture} where id = ${group!.id}`.execute(
    db,
  );

  const gone = await remove({
    learner: { username: word },
    userId: before.userId,
  });
  assert.equal(gone.status, 204, JSON.stringify(gone.body));

  const contact = await sql<{
    user_id: string | null;
    out: boolean;
  }>`select user_id, marketing_opted_out_at is not null as out
    from whatsapp_contacts where phone_no = ${phone}`.execute(db);
  assert.deepEqual(contact.rows, [{ user_id: null, out: true }]);
  const mine =
    await sql`select 1 from whatsapp_messages where phone_no = ${phone}`.execute(
      db,
    );
  assert.equal(mine.rows.length, 1);
  const left = await sql<{ id: string }>`select id from pending_actions
    where id = any(${actions.map((action) => action.id)}::uuid[])`.execute(db);
  assert.deepEqual(
    left.rows.map((row) => row.id).sort(),
    [actions[0]!.id, actions[1]!.id].sort(),
  );
  const icon = await sql<{ icon_upload_id: string | null }>`
    select icon_upload_id from chat_rooms where id = ${group!.id}`.execute(db);
  assert.equal(icon.rows[0]?.icon_upload_id, picture);
});

test("their words leave the team's tasks, old notices and the ends of others' sentences", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const person = await signedUpLearner(flow, "quoted");
  const friend = await signedUpLearner(flow, "quoting");
  const { username } = person.learner;
  const email = person.learner.email.toLowerCase();
  const thread = await insertThread(
    course,
    friend.userId,
    `Thanks @${username}. Not @${username}.b though, @${username}.`,
  );
  await sql`insert into learning_mentions (id, source_type, source_id, mentioned_user_id)
    values (gen_random_uuid(), 'thread', ${thread}, ${person.userId})`.execute(
    db,
  );
  await sql`insert into notifications (id, source_event_id, recipient_user_id, type, category, title, body, deep_link)
    values (gen_random_uuid(), gen_random_uuid(), ${adminId}, 'email.unsubscribed', 'system',
      'A learner unsubscribed', ${`Someone (${email}) unsubscribed`}, ${`/students/${username}`})`.execute(
    db,
  );
  const room = await openDirect(admin, person.userId);
  const words = "My number is 5550001234 and my mother is ill";
  const message = await insertMessage(room, person.userId, words);
  const second = await insertMessage(room, person.userId, `${words} today`);
  const make = async (seq: string, title?: string) => {
    const made = await admin.post<{ task: { id: string | number } }>(
      "/v1/tasks/from-message",
      {
        roomId: room,
        seq: Number(seq),
        assigneeId: adminId,
        ...(title ? { title } : {}),
      },
    );
    assert.ok(made.status < 300, JSON.stringify(made.body));
    return String(made.body.data!.task.id);
  };
  const copied = await make(message.seq);
  const titled = await make(second.seq, "Call back on Monday");
  // Changed after the task was made: only what the team wrote since is kept.
  const third = await insertMessage(room, person.userId, `${words} again`);
  const fourth = await insertMessage(room, person.userId, `${words} still`);
  const reworked = await make(third.seq);
  const untouched = await make(fourth.seq);
  const rewritten = await admin.patch(`/v1/tasks/${reworked}`, {
    title: "Send the form",
    description: "The team's own plan",
  });
  assert.equal(rewritten.status, 200, JSON.stringify(rewritten.body));
  // Added to, but the learner's words are still in it.
  const fifth = await insertMessage(room, person.userId, `${words} too`);
  const extended = await make(fifth.seq);
  const added = await admin.patch(`/v1/tasks/${extended}`, {
    title: `${words} too: call`,
    description: `${words} too\n\nCalled them`,
  });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const sixth = await insertMessage(room, person.userId, `${words} yet`);
  const named = await make(sixth.seq, "Call about the form");
  await sql`update chat_messages set body = 'Never mind', edited_at = now()
    where id = any(${[third.id, fourth.id, fifth.id, sixth.id]}::uuid[])`.execute(
    db,
  );

  assert.equal((await remove(person)).status, 204);
  assert.deepEqual(await tablesHolding(["5550001234", email]), []);
  const kept = await db
    .selectFrom("learning_threads")
    .select("content")
    .where("id", "=", thread)
    .executeTakeFirstOrThrow();
  assert.equal(
    kept.content,
    `Thanks @deleted-user. Not @${username}.b though, @deleted-user.`,
  );
  const tasks = await sql<{ id: string; title: string; description: string }>`
    select id::text, title, description from tasks
    where id = any(${[copied, titled, reworked, untouched, extended, named]}::bigint[])
    order by tasks.id`.execute(db);
  assert.deepEqual(tasks.rows, [
    { id: copied, title: "From a removed message", description: "" },
    { id: titled, title: "Call back on Monday", description: "" },
    {
      id: reworked,
      title: "Send the form",
      description: "The team's own plan",
    },
    { id: untouched, title: "From a removed message", description: "" },
    { id: extended, title: "From a removed message", description: "" },
    { id: named, title: "From a removed message", description: "" },
  ]);
});

test("two admins at once, a sign-in and messages under way: gone once, and nothing comes back", async () => {
  for (let round = 0; round < 4; round += 1) {
    const person = await signedUpLearner(flow, "hurried");
    const friend = await signedUpLearner(flow, "friend");
    const room = await openDirect(admin, person.userId);
    const back = flow.visitor();
    const answers = await Promise.all([
      remove(person),
      remove(person),
      back.signIn(person.learner.email).catch(() => null),
      ...Array.from({ length: 5 }, () =>
        person.client
          .post(`/v1/chat/rooms/${room}/messages`, {
            clientId: crypto.randomUUID(),
            body: "Quick",
          })
          .then(() => null),
      ),
    ]);
    const statuses = [answers[0]!.status, answers[1]!.status].sort();
    assert.ok(
      statuses[0] === 204 && (statuses[1] === 204 || statuses[1] === 404),
      JSON.stringify(statuses),
    );
    assert.equal(await exists(person.userId), false);
    assert.equal(await exists(friend.userId), true);
    assert.equal(await back.whoAmI(), null);
    assert.equal(await person.client.whoAmI(), null);
    assert.deepEqual(
      await tablesHolding([person.userId]).then((rows) =>
        rows.filter(
          (row) =>
            !row.startsWith("account_deletion_files") &&
            // Counted for a message that was under way; gone in a minute.
            !row.startsWith("rate_limit_counters"),
        ),
      ),
      [],
    );
  }
});

test("files are removed after the deletion, tried again after a failure, and looked at once more a day later", async () => {
  await db.deleteFrom("account_deletion_files").execute();
  const person = await signedUpLearner(flow, "files");
  assert.equal((await remove(person)).status, 204);
  const folder = `public/avatars/${person.userId}`;
  const deleted: string[] = [];
  let broken = true;
  const storage = {
    async deleteObject(key: string) {
      deleted.push(key);
    },
    async deletePrefix(prefix: string) {
      if (broken) throw new Error(`cannot reach ${prefix}`);
      deleted.push(prefix);
    },
  };
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  assert.deepEqual(await removeFilesOfDeletedAccounts(db, storage, at(1)), {
    removed: 0,
    failed: 1,
  });
  broken = false;
  await removeFilesOfDeletedAccounts(db, storage, at(1.5));
  assert.deepEqual(deleted, [], "it waits before trying again");
  await removeFilesOfDeletedAccounts(db, storage, at(10));
  assert.deepEqual(deleted, [folder]);
  await removeFilesOfDeletedAccounts(db, storage, at(25 * 60));
  assert.deepEqual(deleted, [folder, folder]);
  const left = await db
    .selectFrom("account_deletion_files")
    .select("id")
    .execute();
  assert.deepEqual(left, []);
});
