import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isOptOutText,
  readPreferences,
  readTemplateEvents,
  readWebhookPayload,
} from "../whatsapp/whatsapp.webhook-payload.ts";

const delivery = (field: string, value: object) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "waba", changes: [{ field, value }] }],
});

await test("template events are read with their account", () => {
  const [event] = readTemplateEvents(
    delivery("message_template_status_update", {
      event: "APPROVED",
      message_template_id: 123456,
      message_template_name: "offer",
      message_template_language: "en",
    }),
  );
  assert.equal(event?.businessAccountId, "waba");
  assert.equal(event?.templateId, "123456");
  assert.equal(event?.name, "offer");
  assert.deepEqual(readTemplateEvents(delivery("messages", {})), []);
});

await test("a status names our recipient and the number it went to", () => {
  const [change] = readWebhookPayload(
    delivery("messages", {
      statuses: [
        {
          id: "wamid.1",
          status: "sent",
          timestamp: "1764750000",
          recipient_id: "919876543210",
          biz_opaque_callback_data: "our-recipient",
        },
      ],
    }),
  );
  assert.deepEqual(change?.statuses, [
    {
      waMessageId: "wamid.1",
      status: "sent",
      at: new Date(1764750000_000),
      reference: "our-recipient",
      phoneNo: "+919876543210",
    },
  ]);
});

await test("a marketing stop or resume inside WhatsApp is read", () => {
  const preferences = readPreferences(
    delivery("user_preferences", {
      metadata: { phone_number_id: "1050" },
      user_preferences: [
        {
          wa_id: "919876543210",
          category: "marketing_messages",
          value: "stop",
          timestamp: 1764750000,
        },
        { wa_id: "919876543210", category: "other", value: "stop" },
      ],
    }),
  );
  assert.equal(preferences.length, 1);
  assert.equal(preferences[0]?.phoneNo, "+919876543210");
  assert.equal(preferences[0]?.value, "stop");
});

await test("a tapped button carries its payload, and stops promotions", () => {
  const [change] = readWebhookPayload(
    delivery("messages", {
      messages: [
        {
          from: "919876543210",
          id: "wamid.button",
          timestamp: "1764750000",
          type: "button",
          button: { text: "Stop promotions", payload: "veolms:x" },
        },
      ],
    }),
  );
  assert.equal(change?.messages[0]?.buttonPayload, "veolms:x");
  assert.equal(isOptOutText(change!.messages[0]!.body), true);
});
