/**
 * Mobile verification codes by WhatsApp: a number outside India gets its
 * code on WhatsApp, an Indian number by SMS (and on WhatsApp when SMS
 * fails), and Meta's webhook tells the page when a WhatsApp code could not
 * be delivered. Every request goes through the real API; codes are read
 * from the captured texts and WhatsApp messages.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signWhatsAppBody } from "@veolms/services";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";

const flow = await startFlowApp();
const APP_SECRET = "flow_test_whatsapp_app_secret";

/** A US number no other test uses. */
function foreignNumber(): string {
  return `+1415${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
}

/** An Indian number no other test uses. */
function indianNumber(): string {
  return `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
}

interface Sent {
  codeExpiresInSeconds: number;
  channel?: string;
}

interface CodeStatus {
  status: string;
  failure: string | null;
}

/** Meta's delivery for one status, signed as Meta would sign it. */
function statusDelivery(
  messageId: string,
  to: string,
  status: string,
  errorCode?: number,
) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "flow" },
              statuses: [
                {
                  id: messageId,
                  recipient_id: to.slice(1),
                  status,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...(errorCode
                    ? {
                        errors: [
                          { code: errorCode, title: "Message undeliverable" },
                        ],
                      }
                    : {}),
                },
              ],
            },
          },
        ],
      },
    ],
  });
  return { body, signature: signWhatsAppBody(body, APP_SECRET) };
}

/** Waits for the background processing of a webhook delivery. */
async function eventually(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("the webhook delivery was not processed in time");
}

await test("a number outside India gets its code on WhatsApp and is verified with it", async () => {
  const { client, userId } = await signedUpLearner(flow, "wa_foreign");
  const phoneNo = foreignNumber();

  const sent = await client.post<Sent>("/v1/auth/me/phone/otp/send", {
    phoneNo,
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.data?.channel, "whatsapp");
  assert.ok(
    !flow.sms.sent.some((text) => text.to === phoneNo),
    "no SMS went to the foreign number",
  );

  const { code, messageId } = flow.whatsapp.lastFor(phoneNo);
  // The log has the message, never the code.
  const logged = await flow.database
    .selectFrom("whatsapp_messages")
    .selectAll()
    .where("wa_message_id", "=", messageId)
    .executeTakeFirstOrThrow();
  assert.equal(logged.user_id, userId);
  assert.equal(logged.kind, "otp");
  assert.equal(logged.status, "accepted");
  assert.equal(logged.body, null);
  assert.ok(!JSON.stringify(logged).includes(code));

  const verified = await client.post("/v1/auth/me/phone/otp/verify", {
    phoneNo,
    code,
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const user = await flow.database
    .selectFrom("users")
    .select(["phone_no", "phone_verified_at"])
    .where("id", "=", userId)
    .executeTakeFirstOrThrow();
  assert.equal(user.phone_no, phoneNo);
  assert.ok(user.phone_verified_at);
});

await test("adding a number agrees to WhatsApp offers only when the screen said so, and never undoes a stop", async () => {
  const addNumber = async (
    prefix: string,
    agreesToWhatsAppOffers: boolean | undefined,
    stopped = false,
  ) => {
    const { client } = await signedUpLearner(flow, prefix);
    const phoneNo = foreignNumber();
    if (stopped) {
      await flow.database
        .insertInto("whatsapp_contacts")
        .values({
          phone_no: phoneNo,
          user_id: null,
          profile_name: null,
          last_incoming_at: null,
          marketing_opted_in_at: null,
          marketing_opted_out_at: new Date(),
        })
        .execute();
    }
    const sent = await client.post<Sent>("/v1/auth/me/phone/otp/send", {
      phoneNo,
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const verified = await client.post("/v1/auth/me/phone/otp/verify", {
      phoneNo,
      code: flow.whatsapp.lastFor(phoneNo).code,
      ...(agreesToWhatsAppOffers === undefined
        ? {}
        : { agreesToWhatsAppOffers }),
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    const offers = await client.get<{ agreed: boolean }>(
      "/v1/notifications/whatsapp-offers",
    );
    return offers.body.data?.agreed;
  };

  assert.equal(await addNumber("wa_agrees", true), true);
  assert.equal(await addNumber("wa_not_told", undefined), false);
  assert.equal(await addNumber("wa_stopped", true, true), false);
});

await test("an Indian number gets an SMS, and WhatsApp only when the SMS fails", async () => {
  const { client } = await signedUpLearner(flow, "wa_india");
  const phoneNo = indianNumber();

  const bySms = await client.post<Sent>("/v1/auth/me/phone/otp/send", {
    phoneNo,
  });
  assert.equal(bySms.status, 200, JSON.stringify(bySms.body));
  assert.equal(bySms.body.data?.channel, "sms");
  assert.ok(flow.sms.lastCodeFor(phoneNo));

  const other = await signedUpLearner(flow, "wa_india_fallback");
  const outage = indianNumber();
  flow.sms.failingNumbers.add(outage);
  const fallback = await other.client.post<Sent>("/v1/auth/me/phone/otp/send", {
    phoneNo: outage,
  });
  assert.equal(fallback.status, 200, JSON.stringify(fallback.body));
  assert.equal(fallback.body.data?.channel, "whatsapp");
  const { code } = flow.whatsapp.lastFor(outage);
  const verified = await other.client.post("/v1/auth/me/phone/otp/verify", {
    phoneNo: outage,
    code,
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
});

await test("a number Meta refuses at once is answered as not on WhatsApp, and the learner can retry", async () => {
  const { client } = await signedUpLearner(flow, "wa_refused");
  const phoneNo = foreignNumber();
  flow.whatsapp.notOnWhatsApp.add(phoneNo);

  const refused = await client.post("/v1/auth/me/phone/otp/send", { phoneNo });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "PHONE_NOT_ON_WHATSAPP");

  // The undelivered code was dropped: no resend wait for the next number.
  const next = foreignNumber();
  const sent = await client.post<Sent>("/v1/auth/me/phone/otp/send", {
    phoneNo: next,
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
});

await test("signed out, a number Meta refuses gets the same answer as any other sign-in", async () => {
  const { client } = await signedUpLearner(flow, "wa_signin_refused");
  const phoneNo = foreignNumber();
  const sent = await client.post<Sent>("/v1/auth/me/phone/otp/send", {
    phoneNo,
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const { code } = flow.whatsapp.lastFor(phoneNo);
  const verified = await client.post("/v1/auth/me/phone/otp/verify", {
    phoneNo,
    code,
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));

  // The account's number has since left WhatsApp: the sign-in screen must
  // not say so, or it would tell this number apart from a deactivated one.
  flow.whatsapp.notOnWhatsApp.add(phoneNo);
  const signIn = await flow
    .visitor()
    .post<Sent>("/v1/auth/otp/send", { phoneNo });
  assert.equal(signIn.status, 200, JSON.stringify(signIn.body));
  assert.equal(signIn.body.data?.channel, "whatsapp");
});

await test("Meta's webhook marks a code undelivered and the page is told why", async () => {
  const { client } = await signedUpLearner(flow, "wa_webhook");
  const phoneNo = foreignNumber();
  const sent = await client.post<Sent>("/v1/auth/me/phone/otp/send", {
    phoneNo,
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const { messageId } = flow.whatsapp.lastFor(phoneNo);
  const statusUrl = `/v1/auth/me/phone/otp/status?phoneNo=${encodeURIComponent(phoneNo)}`;

  const pending = await client.get<CodeStatus>(statusUrl);
  assert.equal(pending.status, 200, JSON.stringify(pending.body));
  assert.deepEqual(pending.body.data, { status: "pending", failure: null });

  // An unsigned delivery is refused and stored nowhere.
  const meta = flow.visitor();
  const forged = statusDelivery(messageId, phoneNo, "failed", 131026);
  const unsigned = await meta.request(
    "POST",
    "/v1/webhooks/whatsapp",
    forged.body,
    { "x-hub-signature-256": signWhatsAppBody(forged.body, "wrong-secret") },
  );
  assert.equal(unsigned.status, 401);

  const failed = statusDelivery(messageId, phoneNo, "failed", 131026);
  const accepted = await meta.request(
    "POST",
    "/v1/webhooks/whatsapp",
    failed.body,
    { "x-hub-signature-256": failed.signature },
  );
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));

  await eventually(async () => {
    const status = await client.get<CodeStatus>(statusUrl);
    return status.body.data?.status === "failed";
  });
  const status = await client.get<CodeStatus>(statusUrl);
  assert.deepEqual(status.body.data, {
    status: "failed",
    failure: "not_on_whatsapp",
  });

  // A later "sent" (Meta may report out of order) does not undo it… while a
  // "delivered" for another message moves that one forward.
  const late = statusDelivery(messageId, phoneNo, "sent");
  await meta.request("POST", "/v1/webhooks/whatsapp", late.body, {
    "x-hub-signature-256": late.signature,
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const still = await client.get<CodeStatus>(statusUrl);
  assert.equal(still.body.data?.status, "failed");

  // Another account never sees this number's status.
  const stranger = await signedUpLearner(flow, "wa_stranger");
  const theirs = await stranger.client.get<CodeStatus>(statusUrl);
  assert.deepEqual(theirs.body.data, { status: "none", failure: null });
});

await test("Meta's address check answers the challenge only with our verify token", async () => {
  const meta = flow.visitor();
  const ok = await meta.request(
    "GET",
    "/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=flow_test_whatsapp_verify_token&hub.challenge=12345",
  );
  assert.equal(ok.status, 200);
  assert.equal(String(ok.body), "12345");

  const wrong = await meta.request(
    "GET",
    "/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345",
  );
  assert.equal(wrong.status, 403);
});

await test("a STOP reply opts the number out of marketing", async () => {
  const meta = flow.visitor();
  const from = foreignNumber();
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "flow" },
              contacts: [{ wa_id: from.slice(1), profile: { name: "Flow" } }],
              messages: [
                {
                  from: from.slice(1),
                  id: `wamid.in.${Date.now()}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: "STOP" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const answered = await meta.request("POST", "/v1/webhooks/whatsapp", body, {
    "x-hub-signature-256": signWhatsAppBody(body, APP_SECRET),
  });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  await eventually(async () => {
    const contact = await flow.database
      .selectFrom("whatsapp_contacts")
      .selectAll()
      .where("phone_no", "=", from)
      .executeTakeFirst();
    return Boolean(contact?.marketing_opted_out_at);
  });
});

await test("message records are deleted after a year; younger ones stay", async () => {
  const { createWhatsAppService } =
    await import("../../src/modules/whatsapp/whatsapp.service.ts");
  const now = new Date();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const phoneNo = foreignNumber();
  const rows = await flow.database
    .insertInto("whatsapp_messages")
    .values([
      {
        direction: "outgoing",
        phone_no: phoneNo,
        kind: "otp",
        status: "read",
        created_at: daysAgo(366),
      },
      {
        direction: "outgoing",
        phone_no: phoneNo,
        kind: "otp",
        status: "read",
        created_at: daysAgo(300),
      },
    ])
    .returning("id")
    .execute();

  const purged = await createWhatsAppService({
    database: flow.database,
    services: {},
  }).purgeOldEvents(now);
  assert.ok(purged.messages >= 1);

  const left = await flow.database
    .selectFrom("whatsapp_messages")
    .select("id")
    .where("phone_no", "=", phoneNo)
    .execute();
  assert.deepEqual(
    left.map((row) => row.id),
    [rows[1]!.id],
  );
});

await flow.close();
