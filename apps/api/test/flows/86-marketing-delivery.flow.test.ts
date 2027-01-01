/**
 * What Amazon SES reports about marketing emails, from its signed message to
 * the report: delivered, bounced, marked as spam; the addresses never mailed
 * again; a send that pauses itself; clicks saved in batches. Amazon's
 * certificate is one of our own: nothing leaves this machine.
 */
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import { test } from "node:test";

import "./setup/flow-env.ts";

const TOPIC = "arn:aws:sns:ap-south-1:123456789012:email-events";
const CERTIFICATE = "https://sns.ap-south-1.amazonaws.com/flow.pem";
Object.assign(process.env, {
  EMAIL_SES_CONFIGURATION_SET: "marketing",
  EMAIL_SES_TOPIC_ARN: TOPIC,
});

const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const visited: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.includes("amazonaws.com")) return await realFetch(input, init);
  visited.push(url);
  return new Response(
    keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  );
};

const { signedInAdmin, signedUpLearner, startFlowApp } =
  await import("./setup/flow-app.ts");
const { snsSignedText } =
  await import("../../src/modules/marketing/ses-events.ts");
const { applyEmailEvents } =
  await import("../../src/modules/marketing/email-events.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Report {
  stats: Record<
    | "recipients"
    | "sent"
    | "delivered"
    | "opened"
    | "clicked"
    | "bounced"
    | "complained"
    | "failed",
    number
  >;
}

/** Amazon's message, signed by it unless told otherwise. */
async function amazon(
  message: Record<string, string>,
  options: { tamper?: boolean } = {},
) {
  const unsigned = {
    Type: "Notification",
    MessageId: randomUUID(),
    TopicArn: TOPIC,
    Timestamp: new Date().toISOString(),
    SignatureVersion: "2",
    SigningCertURL: CERTIFICATE,
    ...message,
  } as unknown as Parameters<typeof snsSignedText>[0];
  const Signature = crypto
    .createSign("RSA-SHA256")
    .update(snsSignedText(unsigned))
    .sign(keys.privateKey, "base64");
  return await flow.visitor().request(
    "POST",
    "/v1/email/events/ses",
    JSON.stringify({
      ...unsigned,
      Signature,
      ...(options.tamper ? { Message: "{}" } : {}),
    }),
    { "content-type": "text/plain; charset=UTF-8" },
  );
}

const event = (recipientId: string, eventType: string, detail: object) =>
  amazon({
    Message: JSON.stringify({
      eventType,
      mail: {
        timestamp: new Date().toISOString(),
        tags: { recipient: [recipientId] },
      },
      ...detail,
    }),
  });

const timestamp = () => new Date().toISOString();

/** An email that is going out, already sent to this many people. */
async function sending(people: number) {
  const { userId } = await signedUpLearner(flow, "delivery");
  const email = await flow.database
    .insertInto("marketing_emails")
    .values({
      kind: "broadcast",
      name: "Delivery",
      subject: "Delivery",
      status: "sending",
      started_at: new Date(),
    } as never)
    .returning("id")
    .executeTakeFirstOrThrow();
  const users = [
    userId,
    ...Array.from({ length: people - 1 }, () => randomUUID()),
  ];
  if (people > 1) {
    await flow.database
      .insertInto("users")
      .values(
        users.slice(1).map((id) => ({
          id,
          username: `delivery-${id}`,
          display_name: "Delivery",
        })),
      )
      .execute();
  }
  const recipients = await flow.database
    .insertInto("marketing_email_recipients")
    .values(
      users.map((id) => ({
        email_id: email.id,
        user_id: id,
        email: `${id}@delivery.test`,
        status: "sent",
        sent_at: new Date(),
      })) as never,
    )
    .returning(["id", "email"])
    .execute();
  return { id: email.id, recipients };
}

const statsOf = async (id: string) =>
  (await admin.get<Report>(`/v1/marketing/emails/${id}/report`)).body.data!
    .stats;

await test("only our topic, signed by Amazon, is listened to", async () => {
  const confirmed = await amazon({
    Type: "SubscriptionConfirmation",
    Message: "Confirm",
    Token: "token",
    SubscribeURL: "https://sns.ap-south-1.amazonaws.com/?Action=Confirm",
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.ok(visited.some((url) => url.includes("Action=Confirm")));

  assert.equal((await amazon({ Message: "{}" }, { tamper: true })).status, 200);
  const {
    recipients: [person],
    id,
  } = await sending(1);
  const delivered = JSON.stringify({
    eventType: "Delivery",
    mail: { timestamp: timestamp(), tags: { recipient: [person!.id] } },
    delivery: { timestamp: timestamp() },
  });
  assert.equal(
    (await amazon({ Message: delivered }, { tamper: true })).status,
    401,
  );
  assert.equal(
    (await amazon({ Message: delivered, TopicArn: `${TOPIC}-other` })).status,
    401,
  );
  assert.equal((await statsOf(id)).delivered, 0);
});

await test("delivered, bounced and spam reach the report, all at once", async () => {
  const { id, recipients } = await sending(4);
  const [arrived, gone, full, annoyed] = recipients;
  const bounced = (person: typeof arrived, bounceType: string) =>
    event(person!.id, "Bounce", {
      bounce: {
        timestamp: timestamp(),
        bounceType,
        bouncedRecipients: [
          { emailAddress: person!.email, diagnosticCode: "550 5.1.1 unknown" },
        ],
      },
    });
  const answers = await Promise.all([
    event(arrived!.id, "Delivery", { delivery: { timestamp: timestamp() } }),
    event(annoyed!.id, "Delivery", { delivery: { timestamp: timestamp() } }),
    event(annoyed!.id, "Complaint", {
      complaint: {
        timestamp: timestamp(),
        complainedRecipients: [{ emailAddress: annoyed!.email }],
      },
    }),
    bounced(gone, "Permanent"),
    bounced(full, "Transient"),
  ]);
  assert.deepEqual(
    answers.map((answer) => answer.status),
    [200, 200, 200, 200, 200],
  );
  const stats = await statsOf(id);
  assert.deepEqual(
    [stats.sent, stats.delivered, stats.bounced, stats.complained],
    [4, 2, 2, 1],
  );
  // A mailbox that was full is tried again another day; the others never.
  const suppressed = await flow.database
    .selectFrom("email_suppressions")
    .select(["email", "reason"])
    .where(
      "email",
      "in",
      recipients.map((person) => person.email),
    )
    .orderBy("reason")
    .execute();
  assert.deepEqual(suppressed, [
    { email: annoyed!.email, reason: "complaint" },
    { email: gone!.email, reason: "hard_bounce" },
  ]);
});

await test("a send that bounces a lot pauses itself", async () => {
  const { id, recipients } = await sending(40);
  await applyEmailEvents(
    flow.database,
    recipients.slice(0, 12).map((person) => ({
      kind: "bounce" as const,
      ref: { recipientId: person.id },
      at: new Date(),
      hard: true,
      address: person.email,
      detail: null,
    })),
  );
  const email = await flow.database
    .selectFrom("marketing_emails")
    .select(["status", "pause_reason"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.equal(email.status, "paused");
  assert.match(email.pause_reason!, /did not accept/u);

  // A person decides what happens next.
  const act = async (action: string) =>
    await admin.post<{ status: string; pauseReason: string | null }>(
      `/v1/marketing/emails/${id}/${action}`,
      {},
    );
  const resumed = (await act("resume")).body.data!;
  assert.deepEqual([resumed.status, resumed.pauseReason], ["sending", null]);
  assert.equal((await act("resume")).status, 409);
  assert.equal((await act("pause")).body.data!.status, "paused");
  assert.equal((await act("cancel")).body.data!.status, "cancelled");
});

await test("an email that went out before a crash is counted by its report", async () => {
  const {
    id,
    recipients: [person],
  } = await sending(1);
  await flow.database
    .updateTable("marketing_email_recipients")
    .set({ status: "pending", sent_at: null })
    .where("id", "=", person!.id)
    .execute();
  await event(person!.id, "Delivery", {
    delivery: { timestamp: timestamp() },
  });
  assert.equal((await statsOf(id)).sent, 1);
});

test.after(async () => {
  globalThis.fetch = realFetch;
  await flow.close();
});
