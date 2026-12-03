import assert from "node:assert/strict";
import { test } from "node:test";

import type { FastifyBaseLogger } from "fastify";
import {
  authenticationTemplate,
  createWhatsAppClient,
  mapWhatsAppError,
  signWhatsAppBody,
  verifyWhatsAppSignature,
} from "@veolms/services";

import {
  isOptInText,
  isOptOutText,
  readWebhookPayload,
} from "./whatsapp.webhook-payload.ts";

const silent = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return silent;
  },
} as unknown as FastifyBaseLogger;

await test("a webhook signature matches only the body and secret it was made with", () => {
  const body = Buffer.from('{"object":"whatsapp_business_account"}');
  const header = signWhatsAppBody(body, "app-secret");
  assert.equal(verifyWhatsAppSignature(body, header, "app-secret"), true);
  assert.equal(verifyWhatsAppSignature(body, header, "other-secret"), false);
  assert.equal(
    verifyWhatsAppSignature(Buffer.from("{}"), header, "app-secret"),
    false,
  );
  assert.equal(verifyWhatsAppSignature(body, undefined, "app-secret"), false);
  assert.equal(verifyWhatsAppSignature(body, "sha256=zz", "app-secret"), false);
  assert.equal(verifyWhatsAppSignature(body, header, undefined), false);
});

await test("Meta's error codes become our own names", () => {
  assert.equal(mapWhatsAppError(131026), "NOT_ON_WHATSAPP");
  assert.equal(mapWhatsAppError(130429), "RATE_LIMITED");
  assert.equal(mapWhatsAppError(132015), "TEMPLATE_UNAVAILABLE");
  assert.equal(mapWhatsAppError(131042), "PAYMENT_ISSUE");
  assert.equal(mapWhatsAppError(190), "AUTH_FAILED");
  assert.equal(mapWhatsAppError(131047), "WINDOW_CLOSED");
  assert.equal(mapWhatsAppError(undefined, 401), "AUTH_FAILED");
  assert.equal(mapWhatsAppError(undefined, 500), "UNAVAILABLE");
});

await test("the client sends the authentication template with the code in body and button", async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const client = createWhatsAppClient({
    logger: silent,
    settings: {
      phoneNumberId: "1050",
      accessToken: "token",
      graphVersion: "v24.0",
      graphBaseUrl: "https://graph.test",
    },
    fetch: (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ messages: [{ id: "wamid.9" }] }), {
        status: 200,
      });
    }) as typeof fetch,
  });
  assert.equal(client.mode, "cloud");
  const result = await client.sendTemplate(
    "+14155550123",
    authenticationTemplate("procodrr_verification_code", "en", "654321"),
  );
  assert.deepEqual(result, { status: "sent", messageId: "wamid.9" });
  assert.equal(requests[0]!.url, "https://graph.test/v24.0/1050/messages");
  const headers = requests[0]!.init.headers as Record<string, string>;
  assert.equal(headers.authorization, "Bearer token");
  const sent = JSON.parse(String(requests[0]!.init.body));
  assert.equal(sent.to, "14155550123");
  assert.equal(sent.type, "template");
  assert.equal(sent.template.name, "procodrr_verification_code");
  assert.deepEqual(sent.template.language, { code: "en" });
  assert.equal(sent.template.components[0].parameters[0].text, "654321");
  assert.equal(sent.template.components[1].sub_type, "url");
  assert.equal(sent.template.components[1].parameters[0].text, "654321");
});

await test("a refused send comes back as our error, and an unreachable Meta as UNAVAILABLE", async () => {
  const refusing = createWhatsAppClient({
    logger: silent,
    settings: { phoneNumberId: "1", accessToken: "t", graphVersion: "v24.0" },
    fetch: (async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 131042,
            message: "Business eligibility payment issue",
          },
        }),
        { status: 400 },
      )) as unknown as typeof fetch,
  });
  const refused = await refusing.sendText("+14155550123", "hi");
  assert.equal(refused.status, "failed");
  assert.equal(refused.status === "failed" && refused.code, "PAYMENT_ISSUE");

  const offline = createWhatsAppClient({
    logger: silent,
    settings: { phoneNumberId: "1", accessToken: "t", graphVersion: "v24.0" },
    fetch: (async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch,
  });
  const failed = await offline.sendText("+14155550123", "hi");
  assert.equal(failed.status === "failed" && failed.code, "UNAVAILABLE");
});

await test("without a number ID and token the client only logs", async () => {
  const client = createWhatsAppClient({
    logger: silent,
    settings: { graphVersion: "v24.0" },
    fetch: (async () => {
      throw new Error("must not be called");
    }) as unknown as typeof fetch,
  });
  assert.equal(client.mode, "console");
  assert.deepEqual(
    await client.sendTemplate(
      "+14155550123",
      authenticationTemplate("t", "en", "111111"),
    ),
    { status: "logged" },
  );
});

await test("a webhook body is read into statuses, messages and profile names", () => {
  const [change] = readWebhookPayload({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "2068016557471998",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "1050" },
              contacts: [{ wa_id: "14155550123", profile: { name: "Ana" } }],
              statuses: [
                { id: "wamid.1", status: "delivered", timestamp: "1764750000" },
                {
                  id: "wamid.2",
                  status: "failed",
                  timestamp: "1764750001",
                  errors: [
                    {
                      code: 131026,
                      title: "Message undeliverable",
                      error_data: { details: "not on WhatsApp" },
                    },
                  ],
                },
                { id: "wamid.3", status: "weird" },
              ],
              messages: [
                {
                  from: "14155550123",
                  id: "wamid.in",
                  timestamp: "1764750002",
                  type: "text",
                  text: { body: "STOP" },
                },
                { from: "x", id: "bad" },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.ok(change);
  assert.equal(change.phoneNumberId, "1050");
  assert.equal(change.statuses.length, 2);
  assert.equal(change.statuses[0]!.status, "delivered");
  assert.equal(
    change.statuses[0]!.at.toISOString(),
    new Date(1764750000 * 1000).toISOString(),
  );
  assert.equal(change.statuses[1]!.errorMetaCode, 131026);
  assert.equal(change.statuses[1]!.errorMessage, "not on WhatsApp");
  assert.equal(change.messages.length, 1);
  assert.equal(change.messages[0]!.phoneNo, "+14155550123");
  assert.equal(change.messages[0]!.body, "STOP");
  assert.equal(change.profileNames.get("+14155550123"), "Ana");

  assert.deepEqual(readWebhookPayload({ object: "page" }), []);
  assert.deepEqual(readWebhookPayload(null), []);
});

await test("STOP-like replies opt out, START opts back in", () => {
  assert.equal(isOptOutText("STOP"), true);
  assert.equal(isOptOutText(" Unsubscribe! "), true);
  assert.equal(isOptOutText("please stop sending videos"), false);
  assert.equal(isOptOutText(null), false);
  assert.equal(isOptInText("start"), true);
  assert.equal(isOptInText("stop"), false);
});
