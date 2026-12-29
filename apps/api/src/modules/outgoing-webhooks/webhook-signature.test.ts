import assert from "node:assert/strict";
import { test } from "node:test";

import { createWebhookSecret, signatureHeaders } from "./webhook-signature.ts";

// Published at https://docs.svix.com/receiving/verifying-payloads/how-manual
const published = {
  secret: "whsec_plJ3nmyCDGBKInavdOK15jsl",
  id: "msg_loFOjxBNrRLzqYUf",
  sentAt: new Date(1731705121_000),
  body: '{"event_type":"ping","data":{"success":true}}',
  signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
};

await test("the signature is the published one for the published message", () => {
  assert.deepEqual(
    signatureHeaders({ ...published, secrets: [published.secret] }),
    {
      "webhook-id": published.id,
      "webhook-timestamp": "1731705121",
      "webhook-signature": published.signature,
    },
  );
});

await test("while a secret is renewed, both sign", () => {
  const renewed = createWebhookSecret();
  const both = signatureHeaders({
    ...published,
    secrets: [renewed, published.secret],
  })["webhook-signature"]!.split(" ");
  assert.equal(both.length, 2);
  assert.equal(both[1], published.signature);
  assert.notEqual(both[0], published.signature);
});

await test("a changed body, id or time changes the signature", () => {
  const sign = (change: object) =>
    signatureHeaders({ ...published, secrets: [published.secret], ...change })[
      "webhook-signature"
    ];
  for (const change of [
    { body: `${published.body} ` },
    { id: "msg_other" },
    { sentAt: new Date(1731705122_000) },
  ]) {
    assert.notEqual(sign(change), published.signature);
  }
});

await test("a secret is 32 random bytes and never the same", () => {
  const secret = createWebhookSecret();
  assert.match(secret, /^whsec_[A-Za-z0-9+/]{43}=$/);
  assert.notEqual(createWebhookSecret(), secret);
});
