import assert from "node:assert/strict";
import { test } from "node:test";
import { createNotificationIntents } from "./notifications.handlers.ts";
import { renderNotificationTemplate } from "./notifications.templates.ts";

const person = "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6b";
const event = {
  recipientUserId: person,
  connectionId: "7a1b2c3d-8b7d-4e6f-a5c4-1b2d3e4f5a6b",
  appName: "Claude",
  returnHost: "claude.ai",
};
const dependencies = { listActiveCourseRecipientUserIds: async () => [] };
const intentsOf = (payload: typeof event | Record<string, unknown>) =>
  createNotificationIntents(
    "auth.ai_app_connected",
    payload as typeof event,
    dependencies,
  );

await test("a newly connected AI app is always told to its person, in the app and by email", async () => {
  const [intent] = await intentsOf(event);
  assert.ok(intent);
  assert.equal(intent.recipientUserId, person);
  assert.equal(intent.mandatory, true);
  assert.deepEqual(intent.channels, ["in_app", "email"]);
  const { inApp } = renderNotificationTemplate(
    intent.templateKey,
    intent.templateData,
    null,
  );
  assert.equal(inApp.title, "An AI app was connected");
  assert.match(inApp.body, /Claude/);
  assert.match(inApp.body, /claude\.ai/);
});

await test("the app's own name is cut at 60 characters; a personal key has no website to name", async () => {
  const [intent] = await intentsOf({
    ...event,
    appName: "x".repeat(200),
    returnHost: null,
  });
  const { inApp } = renderNotificationTemplate(
    intent!.templateKey,
    intent!.templateData,
    null,
  );
  assert.ok(inApp.body.includes("x".repeat(60)));
  assert.ok(!inApp.body.includes("x".repeat(61)));
  assert.doesNotMatch(inApp.body, /null|undefined/);
});
