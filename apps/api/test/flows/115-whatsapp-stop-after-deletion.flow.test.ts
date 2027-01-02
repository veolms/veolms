/**
 * Someone who stopped our WhatsApp offers and is then deleted for good gets
 * none when their number comes back, in a list or with a new account, until
 * they say yes again. Sign-in codes still reach them. No message leaves this
 * machine: the test app keeps what would be sent.
 */
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import { sql } from "kysely";

import "./setup/flow-env.ts";

import type {
  CheckMarketingPeopleResponse,
  MarketingList,
  WhatsAppAudienceCountResponse,
  WhatsAppCampaign,
} from "@veolms/contracts";

Object.assign(process.env, {
  WHATSAPP_PHONE_NUMBER_ID: "flow",
  WHATSAPP_BUSINESS_ACCOUNT_ID: "waba",
  WHATSAPP_ACCESS_TOKEN: "flow-token",
  WHATSAPP_MARKETING_ENABLED: "true",
  // Nobody listens there, should anything try.
  WHATSAPP_GRAPH_BASE_URL: "http://127.0.0.1:9",
});

const { signedInAdmin, signedUpLearner, startFlowApp } =
  await import("./setup/flow-app.ts");
const { ok } = await import("./setup/flow-checkout-reminders.ts");
const { signWhatsAppBody } = await import("@veolms/services");
const { config } = await import("../../src/config.ts");
const { createWhatsAppCampaignSender, createWhatsAppMarketingContext } =
  await import("../../src/modules/whatsapp-marketing/index.ts");
const { hasStoppedOffers } =
  await import("../../src/modules/whatsapp-marketing/whatsapp-audience.ts");
const { phoneMarkerOf } =
  await import("../../src/modules/whatsapp/whatsapp-optout-markers.ts");
const { markerOf } =
  await import("../../src/modules/marketing/marketing-optout-markers.ts");
const { addListConsents, setMarketingConsents } =
  await import("../../src/modules/whatsapp/index.ts");

const flow = await startFlowApp();
const db = flow.database;
const admin = await signedInAdmin(flow);
const sender = createWhatsAppCampaignSender(
  createWhatsAppMarketingContext({
    database: db,
    services: flow.services,
    logger: flow.app.log,
  }),
);

const lists: string[] = [];
const phones: string[] = [];
const template = (
  await sql<{ id: string }>`
    insert into whatsapp_templates
      (meta_template_id, name, language, category, kind, status, components, draft)
    values (${randomUUID()}, ${`again_${Date.now()}`}, 'en', 'marketing',
      'standard', 'approved', '[]'::jsonb, ${JSON.stringify({
        name: "again",
        language: "en",
        category: "marketing",
        parameterFormat: "named",
        body: "A new course is open for you today.",
        samples: {},
        buttons: [
          { type: "quick_reply", text: "Stop promotions", optOut: true },
        ],
      })}::jsonb)
    returning id`.execute(db)
).rows[0]!.id;

// Other tests share this database and look at these tables as a whole.
after(async () => {
  await sql`delete from whatsapp_campaigns where template_id = ${template}::uuid`.execute(
    db,
  );
  await sql`delete from whatsapp_templates where id = ${template}::uuid`.execute(
    db,
  );
  await sql`delete from marketing_lists where id = any(${lists}::uuid[])`.execute(
    db,
  );
  await sql`delete from whatsapp_optout_markers`.execute(db);
  await sql`delete from whatsapp_messages where phone_no = any(${phones}::text[])`.execute(
    db,
  );
  await sql`delete from whatsapp_contacts where phone_no = any(${phones}::text[])`.execute(
    db,
  );
  await sql`update users set phone_no = null, phone_verified_at = null
    where phone_no = any(${phones}::text[])`.execute(db);
  await flow.close();
});

/** The UK keeps 07700 900000 to 900999 for made-up people. */
let next = 0;
function madeUpNumber(): string {
  const phoneNo = `+447700900${String(next++).padStart(3, "0")}`;
  phones.push(phoneNo);
  return phoneNo;
}

/** A new account that confirmed this number. */
async function account(phoneNo: string) {
  const made = await signedUpLearner(flow, "wa_stop");
  await db
    .updateTable("users")
    .set({ phone_no: phoneNo, phone_verified_at: new Date() })
    .where("id", "=", made.userId)
    .execute();
  return made;
}
type Account = Awaited<ReturnType<typeof account>>;

const choose = async (person: Account, agreed: boolean) =>
  assert.deepEqual(
    ok(
      await person.client.put("/v1/notifications/whatsapp-offers", { agreed }),
    ),
    { agreed },
  );
const agreesNow = async (person: Account) =>
  ok<{ agreed: boolean }>(
    await person.client.get("/v1/notifications/whatsapp-offers"),
  ).agreed;

async function deleteForGood(person: Account) {
  const { username } = person.learner;
  const answer = await admin.post(`/v1/students/${username}/delete`, {
    studentId: person.userId,
    confirmUsername: username,
  });
  assert.equal(answer.status, 204, JSON.stringify(answer.body));
}

const isMarked = async (phoneNo: string) =>
  (
    await sql`select 1 from whatsapp_optout_markers
      where phone_hash = ${phoneMarkerOf(sql`${phoneNo}::text`)}`.execute(db)
  ).rows.length === 1;

const contactOf = (phoneNo: string) =>
  db
    .selectFrom("whatsapp_contacts")
    .select(["marketing_opted_in_at", "marketing_opted_out_at"])
    .where("phone_no", "=", phoneNo)
    .executeTakeFirst();

const inList = (phoneNo: string) => ({
  people: [{ name: "Back again", phone: phoneNo }],
  dialCode: "91",
});

/** Someone the academy says agreed to offers. */
async function importList(phoneNo: string): Promise<string> {
  const list = ok<MarketingList>(
    await admin.post("/v1/marketing/lists", {
      name: `Again ${randomUUID().slice(0, 8)}`,
      source: "csv",
      agreed: true,
      ...inList(phoneNo),
    }),
  );
  lists.push(list.id);
  return list.id;
}

const audienceOf = (who: { listIds?: string[]; userIds?: string[] }) => ({
  segment: { type: "none" },
  excludeCourseIds: [],
  ...who,
});

const count = async (who: Parameters<typeof audienceOf>[0]) =>
  ok<WhatsAppAudienceCountResponse>(
    await admin.post("/v1/marketing/whatsapp/audience/count", {
      audience: audienceOf(who),
    }),
  );

/** Always gets it: a campaign for nobody can't be sent. */
const otherPhone = madeUpNumber();
const other = await account(otherPhone);
await choose(other, true);

/** Sends a campaign to them; how many offers reached the number. */
async function offersTo(
  phoneNo: string,
  who: { listIds?: string[]; userIds?: string[] },
  betweenListingAndSending?: () => Promise<unknown>,
): Promise<number> {
  const { id } = ok<WhatsAppCampaign>(
    await admin.post("/v1/marketing/whatsapp/campaigns", {
      name: "Offer",
      templateId: template,
      variables: { values: {} },
      audience: audienceOf({
        ...who,
        userIds: [other.userId, ...(who.userIds ?? [])],
      }),
    }),
  );
  const before = flow.whatsapp.sent.length;
  ok(await admin.post(`/v1/marketing/whatsapp/campaigns/${id}/send`, {}));
  await betweenListingAndSending?.();
  await sender.runOnce();
  const sent = flow.whatsapp.sent.slice(before).map((message) => message.to);
  assert.ok(sent.includes(otherPhone), "the campaign went out");
  return sent.filter((to) => to === phoneNo).length;
}

const said = (phoneNo: string, body: string, at = new Date()) => ({
  field: "messages",
  value: {
    metadata: { phone_number_id: "flow" },
    messages: [
      {
        from: phoneNo.slice(1),
        id: `wamid.said.${randomUUID()}`,
        timestamp: String(Math.floor(at.getTime() / 1000)),
        type: "text",
        text: { body },
      },
    ],
  },
});
const turned = (
  phoneNo: string,
  value: "stop" | "resume",
  numberId = "flow",
  at = new Date(),
) => ({
  field: "user_preferences",
  value: {
    metadata: { phone_number_id: numberId },
    user_preferences: [
      {
        wa_id: phoneNo.slice(1),
        category: "marketing_messages",
        value,
        timestamp: Math.floor(at.getTime() / 1000),
      },
    ],
  },
});
const refusedOffer = (phoneNo: string) => ({
  field: "messages",
  value: {
    metadata: { phone_number_id: "flow" },
    statuses: [
      {
        id: `wamid.refused.${randomUUID()}`,
        recipient_id: phoneNo.slice(1),
        status: "failed",
        timestamp: String(Math.floor(Date.now() / 1000)),
        errors: [{ code: 131050, title: "Turned off" }],
      },
    ],
  },
});
const delivery = (...changes: object[]) =>
  JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "waba", changes }],
  });

/** Stored, as when the server restarted before it could process it. */
const leaveWaiting = (...changes: object[]) =>
  sql`insert into whatsapp_webhook_events (payload)
    values (${delivery(...changes)}::jsonb)`.execute(db);

/** Meta tells us, and it is processed. */
async function receive(...changes: object[]) {
  const body = delivery(...changes);
  const answer = await flow
    .visitor()
    .request("POST", "/v1/webhooks/whatsapp", body, {
      "x-hub-signature-256": signWhatsAppBody(
        body,
        "flow_test_whatsapp_app_secret",
      ),
    });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const waiting = await sql`select 1 from whatsapp_webhook_events
      where processed_at is null and payload = ${body}::jsonb`.execute(db);
    if (!waiting.rows.length) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("the delivery was not processed in time");
}

/** Every table with this text in any column. */
async function tablesHolding(word: string): Promise<string[]> {
  const tables = await sql<{ name: string }>`
    select table_name as name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'`.execute(db);
  const found: string[] = [];
  for (const { name } of tables.rows) {
    const hit = await sql`select 1 from ${sql.table(name)} t
      where t::text like ${`%${word}%`} limit 1`.execute(db);
    if (hit.rows.length) found.push(name);
  }
  return found;
}

test("who stopped gets no offers when the number comes back, until they say yes themselves", async () => {
  const phoneNo = madeUpNumber();
  const person = await account(phoneNo);
  await choose(person, true);
  await receive(said(phoneNo, "STOP"));
  assert.equal(await agreesNow(person), false);
  await deleteForGood(person);

  assert.equal(await isMarked(phoneNo), true);
  assert.deepEqual(await tablesHolding(phoneNo.slice(1)), []);

  // In a list, with the academy's word that they agreed.
  const { rows } = ok<CheckMarketingPeopleResponse>(
    await admin.post("/v1/marketing/lists/check", inList(phoneNo)),
  );
  assert.deepEqual(rows, [{ index: 0, ready: true, notes: ["stopped"] }]);
  const listId = await importList(phoneNo);
  assert.equal(
    await contactOf(phoneNo),
    undefined,
    "the list's yes is not taken",
  );
  const counted = await count({ listIds: [listId] });
  assert.deepEqual([counted.canGetIt, counted.leftOut.stopped], [0, 1]);
  assert.equal(await offersTo(phoneNo, { listIds: [listId] }), 0);
  assert.equal(await hasStoppedOffers(db, phoneNo), true, "nor as a test");

  // They write to us: the team sees that they want no offers.
  await receive(said(phoneNo, "Is the course in Hindi?"));
  const chats = ok<{ chats: { phoneNo: string; stoppedOffers: boolean }[] }>(
    await admin.get(`/v1/whatsapp/chats?search=${encodeURIComponent(phoneNo)}`),
  );
  assert.deepEqual(
    chats.chats.map((chat) => [chat.phoneNo, chat.stoppedOffers]),
    [[phoneNo, true]],
  );

  // With a new account, which has not said a word about offers.
  const again = await account(phoneNo);
  assert.equal(await agreesNow(again), false);
  assert.equal(await offersTo(phoneNo, { userIds: [again.userId] }), 0);
  // Deleted once more, still without a word: the stop stays.
  await deleteForGood(again);
  assert.equal(await isMarked(phoneNo), true);

  const last = await account(phoneNo);
  await choose(last, true);
  assert.equal(await isMarked(phoneNo), false, "their own yes takes it away");
  assert.equal(await agreesNow(last), true);
  assert.equal(await offersTo(phoneNo, { userIds: [last.userId] }), 1);
  await deleteForGood(last);
  assert.equal(await isMarked(phoneNo), false, "yes was their last word");
});

test("signing up again on a screen that mentions offers does not undo the stop of a deleted account", async () => {
  // Confirms a number as the sign-up screen does, which says that a new
  // account agrees to offers.
  const confirmNumber = async (phoneNo: string) => {
    const made = await signedUpLearner(flow, "wa_again");
    ok(await made.client.post("/v1/auth/me/phone/otp/send", { phoneNo }));
    ok(
      await made.client.post("/v1/auth/me/phone/otp/verify", {
        phoneNo,
        code: flow.whatsapp.lastFor(phoneNo).code,
        agreesToWhatsAppOffers: true,
      }),
    );
    return made;
  };

  const fresh = madeUpNumber();
  assert.equal(
    await agreesNow(await confirmNumber(fresh)),
    true,
    "a number that never stopped agrees",
  );

  const phoneNo = madeUpNumber();
  const person = await confirmNumber(phoneNo);
  await receive(said(phoneNo, "STOP"));
  await deleteForGood(person);
  assert.equal(await isMarked(phoneNo), true);

  const again = await confirmNumber(phoneNo);
  assert.equal(await agreesNow(again), false);
  assert.equal(await contactOf(phoneNo), undefined, "no yes is written");
  assert.equal(await isMarked(phoneNo), true);
  assert.equal(await offersTo(phoneNo, { userIds: [again.userId] }), 0);

  await choose(again, true);
  assert.equal(await isMarked(phoneNo), false, "their own yes takes it away");
  assert.equal(await agreesNow(again), true);
});

test("who agreed, never answered, or stopped and said yes again leaves nothing behind", async () => {
  const before: Record<string, (person: Account, phoneNo: string) => unknown> =
    {
      agreed: (person) => choose(person, true),
      "never answered": () => undefined,
      "stopped, then yes": async (person, phoneNo) => {
        await receive(said(phoneNo, "STOP"));
        await choose(person, true);
      },
    };
  for (const [what, act] of Object.entries(before)) {
    const phoneNo = madeUpNumber();
    const person = await account(phoneNo);
    await act(person, phoneNo);
    await deleteForGood(person);
    assert.equal(await isMarked(phoneNo), false, what);
    const listId = await importList(phoneNo);
    assert.equal(await offersTo(phoneNo, { listIds: [listId] }), 1, what);
  }
});

test("a stop that still waits to be processed is kept, and only the last word counts", async () => {
  const stops: Record<string, (phoneNo: string) => object> = {
    "a STOP message": (phoneNo) => said(phoneNo, "STOP"),
    "offers turned off in WhatsApp": (phoneNo) => turned(phoneNo, "stop"),
    "Meta refusing an offer": refusedOffer,
  };
  for (const [what, stop] of Object.entries(stops)) {
    const phoneNo = madeUpNumber();
    const neighbour = madeUpNumber();
    const person = await account(phoneNo);
    await choose(person, true);
    // Someone else's stop in the same delivery is left for the worker.
    await leaveWaiting(stop(phoneNo), stop(neighbour));
    await deleteForGood(person);
    assert.equal(await isMarked(phoneNo), true, what);
    assert.deepEqual(await tablesHolding(phoneNo.slice(1)), [], what);
    assert.equal(await contactOf(neighbour), undefined, what);
    assert.deepEqual(
      await tablesHolding(neighbour.slice(1)),
      ["whatsapp_webhook_events"],
      what,
    );
    await sql`delete from whatsapp_webhook_events
      where payload::text like ${`%${neighbour.slice(1)}%`}`.execute(db);
  }

  const outcome = async (
    act: (person: Account, phoneNo: string) => Promise<unknown>,
  ) => {
    const phoneNo = madeUpNumber();
    const person = await account(phoneNo);
    await act(person, phoneNo);
    await deleteForGood(person);
    await sql`delete from whatsapp_webhook_events where processed_at is null`.execute(
      db,
    );
    return await isMarked(phoneNo);
  };
  const hourAgo = new Date(Date.now() - 3_600_000);
  assert.equal(
    await outcome(async (person, phoneNo) => {
      await leaveWaiting(said(phoneNo, "STOP", hourAgo));
      await choose(person, true);
    }),
    false,
    "an old stop, and a yes since",
  );
  assert.equal(
    await outcome(async (person, phoneNo) => {
      await leaveWaiting(said(phoneNo, "START", hourAgo));
      await receive(said(phoneNo, "hello"));
      await choose(person, true);
      await choose(person, false);
    }),
    true,
    "an old yes, and a stop since",
  );
  assert.equal(
    await outcome(async (_person, phoneNo) => {
      await leaveWaiting(said(phoneNo, "STOP", hourAgo));
      await leaveWaiting(turned(phoneNo, "resume"));
    }),
    false,
    "both wait, the yes is the later one",
  );
  assert.equal(
    await outcome((_person, phoneNo) =>
      leaveWaiting(turned(phoneNo, "stop", "another-number-of-ours")),
    ),
    false,
    "about another sending number, which the worker ignores too",
  );
});

test("offers turned on again in WhatsApp undo the stop, but are no first yes", async () => {
  const phoneNo = madeUpNumber();
  const person = await account(phoneNo);
  await choose(person, true);
  await choose(person, false);
  await deleteForGood(person);
  await receive(turned(phoneNo, "resume"));
  assert.equal(await isMarked(phoneNo), false);
  assert.equal(await contactOf(phoneNo), undefined);
  const again = await account(phoneNo);
  assert.equal(await agreesNow(again), false);
  assert.equal(await offersTo(phoneNo, { userIds: [again.userId] }), 0);

  // START is a yes, also from someone we know nothing else of.
  const starts = madeUpNumber();
  const before = await account(starts);
  await choose(before, true);
  await choose(before, false);
  await deleteForGood(before);
  await receive(said(starts, "START"));
  assert.equal(await isMarked(starts), false);
  const now = await account(starts);
  assert.equal(await agreesNow(now), true);
  assert.equal(await offersTo(starts, { userIds: [now.userId] }), 1);
});

test("a stop in settings in the same second as a waiting yes is kept", async () => {
  const halfPast = (
    column: "marketing_opted_in_at" | "marketing_opted_out_at",
  ) => sql<Date>`date_trunc('second', ${sql.ref(column)}) + interval '500 ms'`;
  const phoneNo = madeUpNumber();
  const person = await account(phoneNo);
  await choose(person, true);
  await choose(person, false);
  const [stopped] = await db
    .updateTable("whatsapp_contacts")
    .set({ marketing_opted_out_at: halfPast("marketing_opted_out_at") })
    .where("phone_no", "=", phoneNo)
    .returning("marketing_opted_out_at as at")
    .execute();
  // Meta gives whole seconds: which of the two came first is not known.
  await leaveWaiting(said(phoneNo, "START", stopped!.at!));
  await deleteForGood(person);
  assert.equal(await isMarked(phoneNo), true);

  // The other way round the stop counts too.
  const other = madeUpNumber();
  const agreed = await account(other);
  await choose(agreed, true);
  const [yes] = await db
    .updateTable("whatsapp_contacts")
    .set({ marketing_opted_in_at: halfPast("marketing_opted_in_at") })
    .where("phone_no", "=", other)
    .returning("marketing_opted_in_at as at")
    .execute();
  await leaveWaiting(said(other, "STOP", yes!.at!));
  await deleteForGood(agreed);
  assert.equal(await isMarked(other), true);
});

test("a stop in settings while the account is being deleted is kept", async () => {
  const phoneNo = madeUpNumber();
  const person = await account(phoneNo);
  await choose(person, true);
  await db
    .updateTable("whatsapp_contacts")
    .set({ marketing_opted_in_at: new Date(Date.now() - 60_000) })
    .where("phone_no", "=", phoneNo)
    .execute();
  await leaveWaiting(said(phoneNo, "START", new Date(Date.now() - 30_000)));

  // The stop is written, and commits only once the deletion waits for it.
  let written!: () => void;
  let commit!: () => void;
  const isWritten = new Promise<void>((resolve) => (written = resolve));
  const mayCommit = new Promise<void>((resolve) => (commit = resolve));
  const stop = db.transaction().execute(async (trx) => {
    await setMarketingConsents(trx, [
      { phoneNo, agreed: false, at: new Date() },
    ]);
    written();
    await mayCommit;
  });
  await isWritten;
  const deleted = deleteForGood(person);
  let waited = false;
  for (let attempt = 0; attempt < 200 && !waited; attempt += 1) {
    const waiting = await sql`select 1 from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`.execute(
      db,
    );
    waited = waiting.rows.length > 0;
    if (!waited) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  commit();
  await stop;
  await deleted;
  assert.ok(waited, "the deletion never waited for the stop");
  assert.equal(await isMarked(phoneNo), true);
});

test("an older yes that arrives after the deletion does not undo the stop", async () => {
  const hourAgo = new Date(Date.now() - 3_600_000);
  const late: Record<string, (phoneNo: string) => object> = {
    "offers turned on in WhatsApp": (phoneNo) =>
      turned(phoneNo, "resume", "flow", hourAgo),
    "a START message": (phoneNo) => said(phoneNo, "START", hourAgo),
  };
  for (const [what, yes] of Object.entries(late)) {
    const phoneNo = madeUpNumber();
    const person = await account(phoneNo);
    await choose(person, true);
    await choose(person, false);
    await deleteForGood(person);
    await receive(yes(phoneNo));
    assert.equal(await isMarked(phoneNo), true, what);
    const again = await account(phoneNo);
    assert.equal(await agreesNow(again), false, what);
    assert.equal(await offersTo(phoneNo, { userIds: [again.userId] }), 0, what);
  }
});

test("an offer already queued is stopped, and a list's yes never beats the marker", async () => {
  const phoneNo = madeUpNumber();
  const listId = await importList(phoneNo);
  assert.ok((await contactOf(phoneNo))?.marketing_opted_in_at);
  const mark = () =>
    sql`insert into whatsapp_optout_markers (phone_hash)
      values (${phoneMarkerOf(sql`${phoneNo}::text`)})`.execute(db);
  // As if the list was saved at the very moment of the deletion.
  assert.equal(await offersTo(phoneNo, { listIds: [listId] }, mark), 0);
  const person = await account(phoneNo);
  assert.equal(await agreesNow(person), false);
  // Their own yes still gets through.
  await choose(person, true);
  assert.equal(await isMarked(phoneNo), false);
  assert.equal(await offersTo(phoneNo, { userIds: [person.userId] }), 1);
});

test("a sign-in code still goes out to a marked number", async () => {
  // Codes go by WhatsApp outside India.
  const phoneNo = madeUpNumber();
  const person = await account(phoneNo);
  await receive(said(phoneNo, "STOP"));
  await deleteForGood(person);
  assert.equal(await isMarked(phoneNo), true);

  await account(phoneNo);
  const sent = ok<{ channel: string }>(
    await flow.visitor().post("/v1/auth/otp/send", { phoneNo }),
  );
  assert.equal(sent.channel, "whatsapp");
  assert.match(flow.whatsapp.lastFor(phoneNo).code, /^\d{6}$/u);
  assert.equal(await isMarked(phoneNo), true);
});

test("the marker is an HMAC-SHA256 of its own kind", async () => {
  const phoneNo = "+911234567890";
  const key = crypto
    .createHmac("sha256", config.SESSION_SECRET)
    .update("whatsapp-optout-marker")
    .digest();
  const row = await sql<{ phone: string; email: string }>`
    select ${phoneMarkerOf(sql`${phoneNo}::text`)} as phone,
      ${markerOf(sql`${phoneNo}::text`)} as email`.execute(db);
  assert.equal(
    row.rows[0]!.phone,
    crypto.createHmac("sha256", key).update(phoneNo).digest("hex"),
  );
  assert.notEqual(row.rows[0]!.phone, row.rows[0]!.email);
});

test("a list as long as they come is added at once, without the marked numbers", async () => {
  const start = 911_000_000_000 + crypto.randomInt(1e9);
  const many = Array.from({ length: 5000 }, (_, index) => `+${start + index}`);
  phones.push(...many);
  await sql`insert into whatsapp_optout_markers (phone_hash)
    select ${phoneMarkerOf(sql`e.p`)} from unnest(${many.slice(0, 10)}::text[]) as e(p)`.execute(
    db,
  );
  await addListConsents(db, many, new Date());
  const added = await db
    .selectFrom("whatsapp_contacts")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("phone_no", "in", many)
    .executeTakeFirstOrThrow();
  assert.equal(Number(added.n), 4990);
});
