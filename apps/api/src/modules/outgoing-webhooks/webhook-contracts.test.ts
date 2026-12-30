import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  webhookAmountDecimal,
  webhookDataSchemas,
  webhookExampleData,
  webhookMessageSchema,
} from "@veolms/contracts";

const examples = webhookExampleData("https://academy.test");

for (const type of WEBHOOK_EVENT_TYPES) {
  await test(`the ${type} example is a valid message`, () => {
    const message = {
      id: `evt_${"0".repeat(32)}`,
      type,
      version: 1,
      occurredAt: "2026-12-29T10:15:30.000Z",
      test: true,
      academy: { name: "Academy", url: "https://academy.test" },
      data: examples[type],
    };
    assert.deepEqual(webhookMessageSchema.parse(message), message);
    assert.ok(WEBHOOK_EVENT_LABELS[type].name);
  });
}

await test("the messages in the guide are real ones", () => {
  const guide = readFileSync(
    new URL("../../../../../docs/webhooks.md", import.meta.url),
    "utf8",
  );
  const [message, parts] = [...guide.matchAll(/```json\r?\n(.*?)```/gsu)].map(
    ([, json]) => JSON.parse(json!),
  );
  webhookMessageSchema.parse(message);
  const { source, ...others } = parts;
  const known = Object.assign(
    {},
    ...Object.values(webhookExampleData("https://academy.example")),
  );
  assert.equal(source, examples["user.registered"].source);
  for (const [name, part] of Object.entries(others)) {
    assert.deepEqual(part, known[name], name);
  }
});

await test("a field left out, or one nobody promised, is refused", () => {
  const { email: _email, ...user } = examples["user.registered"].user;
  const schema = webhookDataSchemas["user.registered"];
  assert.equal(schema.safeParse({ user, source: "google" }).success, false);
  assert.equal(
    schema.safeParse({ ...examples["user.registered"], ip: "10.0.0.1" })
      .success,
    false,
  );
});

await test("amounts as text follow the currency's decimals", () => {
  assert.equal(webhookAmountDecimal(49900, "INR"), "499.00");
  assert.equal(webhookAmountDecimal(49905, "INR"), "499.05");
  assert.equal(webhookAmountDecimal(5, "USD"), "0.05");
  assert.equal(webhookAmountDecimal(0, "INR"), "0.00");
  assert.equal(webhookAmountDecimal(500, "JPY"), "500");
});
