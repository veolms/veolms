import assert from "node:assert/strict";
import { test } from "node:test";

import { createNotificationIntents } from "./notifications.handlers.ts";
import { renderNotificationTemplate } from "./notifications.templates.ts";

const learner = "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6b";
const dependencies = { listActiveCourseRecipientUserIds: async () => [] };

await test("the first video warning is a mandatory in-app and email notice", async () => {
  const [intent] = await createNotificationIntents(
    "drm.watch_warning",
    {
      recipientUserId: learner,
      level: 1,
      usedMinutes: 540,
      budgetMinutes: 240,
    },
    dependencies,
  );
  assert.ok(intent);
  assert.equal(intent.recipientUserId, learner);
  assert.equal(intent.mandatory, true);
  assert.deepEqual(intent.channels, ["in_app", "email"]);
});

await test("the first warning names the next step; the second says video is paused", () => {
  const first = renderNotificationTemplate(
    "drm.watch_warning",
    { level: 1, usedMinutes: 540, budgetMinutes: 240 },
    null,
  );
  assert.match(first.inApp.body, /540 minutes/);
  assert.match(first.inApp.body, /240 minutes/);
  assert.match(first.inApp.body, /will be blocked/);
  assert.match(first.email.text, /legal action/);

  const second = renderNotificationTemplate(
    "drm.watch_warning",
    {
      level: 2,
      usedMinutes: 600,
      budgetMinutes: 240,
      blockedUntil: "2026-12-18T10:30:00.000Z",
    },
    null,
  );
  assert.equal(second.inApp.title, "Your video access is paused");
  assert.match(second.inApp.body, /18 Dec 2026/);
});

await test("a warning with an unknown field is refused", async () => {
  await assert.rejects(
    createNotificationIntents(
      "drm.watch_warning",
      {
        recipientUserId: learner,
        level: 1,
        usedMinutes: 1,
        budgetMinutes: 1,
        x: 1,
      },
      dependencies,
    ),
  );
});
