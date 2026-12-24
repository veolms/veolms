import assert from "node:assert/strict";
import { test } from "node:test";

import { readWebhookPayload } from "./whatsapp.webhook-payload.ts";

const read = (message: object) =>
  readWebhookPayload({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messages: [
                {
                  from: "919876543210",
                  id: "wamid.1",
                  timestamp: "1764750000",
                  ...message,
                },
              ],
            },
          },
        ],
      },
    ],
  })[0]!.messages[0]!;

const words = (message: object) => {
  const { type, body } = read(message);
  return [type, body];
};

await test("a file keeps its caption and what Meta needs to fetch it", () => {
  const message = read({
    type: "document",
    document: {
      id: "media.1",
      mime_type: "application/pdf",
      sha256: "abc",
      filename: "receipt.pdf",
      caption: "My receipt",
    },
  });
  assert.equal(message.type, "document");
  assert.equal(message.body, "My receipt");
  assert.deepEqual(message.media, {
    id: "media.1",
    mimeType: "application/pdf",
    sha256: "abc",
    fileName: "receipt.pdf",
  });
  assert.deepEqual(words({ type: "audio", audio: { id: "media.2" } }), [
    "audio",
    null,
  ]);
});

await test("replies, places and contacts are read as words", () => {
  assert.deepEqual(
    words({
      type: "interactive",
      interactive: { type: "list_reply", list_reply: { title: "Fees" } },
    }),
    ["button", "Fees"],
  );
  assert.deepEqual(
    words({
      type: "location",
      location: { latitude: 26.9, longitude: 75.8, name: "Office" },
    }),
    ["location", "Office"],
  );
  assert.deepEqual(
    words({
      type: "location",
      location: { latitude: 26.9, longitude: 75.8 },
    }),
    ["location", "26.9, 75.8"],
  );
  assert.deepEqual(
    words({
      type: "contacts",
      contacts: [
        { name: { formatted_name: "Asha" } },
        { name: { formatted_name: "Ravi" } },
      ],
    }),
    ["contacts", "Asha, Ravi"],
  );
});

await test("a reaction and an unknown kind are told apart", () => {
  assert.deepEqual(words({ type: "reaction", reaction: { emoji: "x" } }), [
    "reaction",
    null,
  ]);
  assert.deepEqual(words({ type: "order", order: {} }), ["unsupported", null]);
  assert.deepEqual(words({ text: { body: "Hello" } }), ["text", "Hello"]);
});
