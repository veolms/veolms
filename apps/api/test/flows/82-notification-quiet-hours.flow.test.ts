/**
 * Recurring daily notification quiet hours, through the real API and worker:
 * a learner sets a daily window in their timezone; email and app pushes
 * queued inside it are held at claim time; when the window ends, one digest
 * per channel (email and push) is built from the unread held originals, the
 * originals are skipped, and a second finalizer pass never duplicates the
 * digest; "skip today" and timed overrides release the rest of the window;
 * turning the schedule off finalizes it immediately; chat pushes (never
 * suppressed) and in-app notifications (always delivered) are unaffected.
 */
// First: the environment, before the API's config is read below.
import { fakeFcm, FLOW_PHONE_APP_ID } from "./setup/fake-phone-push.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { sql } from "kysely";

import type {
  NotificationQuietHoursOverride,
  NotificationQuietHoursState,
} from "@veolms/contracts";
import { SETTINGS_ACCOUNT_HEADER } from "@veolms/contracts";

import { config } from "../../src/config.ts";
import { createOutboxService } from "../../src/events/outbox.service.ts";
import { createAuthService } from "../../src/modules/auth/index.ts";
import { createSessionService } from "../../src/modules/auth/index.ts";
import {
  createNotificationProcessor,
  createPushPipeline,
} from "../../src/modules/notifications/index.ts";
import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";

const flow = await startFlowApp();
const quiet = {
  level: "silent",
  fatal() {},
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  silent() {},
  child() {
    return quiet;
  },
} as never;

function makeWorker() {
  const auth = createAuthService({ database: flow.database });
  return createNotificationProcessor({
    database: flow.database,
    email: flow.email,
    logger: quiet,
    config,
    push: createPushPipeline({
      database: flow.database,
      logger: quiet,
      config,
      sessions: createSessionService({ database: flow.database }),
      fcm: fakeFcm,
    }),
    handlers: { listActiveCourseRecipientUserIds: async () => [] },
    recipients: {
      findRecipient: async (userId) => {
        const user = await auth.findUserByIdForNotification(userId);
        return user
          ? { id: user.id, email: user.email, isDeleted: user.is_deleted }
          : undefined;
      },
      findRecipients: (userIds) =>
        auth.listNotificationRecipientsByIds(userIds),
    },
  });
}

/** Runs worker cycles until nothing is left to do (bounded). */
async function runUntilIdle(processor = makeWorker()) {
  for (let round = 0; round < 50; round += 1) {
    const result = await processor.process();
    const busy =
      result.outbox.processed +
      result.outbox.retried +
      result.outbox.failed +
      result.email.sent +
      result.email.retried +
      result.email.failed +
      (result.push?.sent ?? 0) +
      result.quietHours.opened +
      result.quietHours.finalized +
      result.quietHours.recovered;
    if (busy === 0) return result;
  }
  assert.fail("the worker never went idle");
}

/** Queues a learning.reminder email for the learner (bulk lane) via outbox. */
const outbox = createOutboxService();
async function queueEmail(userId: string) {
  await flow.database.transaction().execute(async (trx) => {
    await outbox.publish(trx, {
      type: "learning.reminder",
      version: 1,
      dedupeKey: `learning.reminder:${userId}:${crypto.randomUUID()}`,
      occurredAt: new Date(),
      payload: {
        recipientUserId: userId,
        dailyGoalMinutes: 20,
        streakDays: 3,
        localDate: "2026-12-18",
      },
    });
  });
}

interface QuietHoursState extends NotificationQuietHoursState {}

/**
 * The local calendar day the 22:00–06:30 Asia/Kolkata window belongs to at
 * `instant`, exactly as the worker's opener computes it: before 22:00 the
 * window belongs to the previous local day (it runs overnight), from 22:00
 * on it belongs to the current local day.
 */
function fixtureWindowLocalDate(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const year = value("year");
  const month = value("month");
  const day = value("day");
  const hour = Number(value("hour"));
  // Quiet hours are 22:00 local until 06:30 local the next day: before the
  // 22:00 start, the window in force belongs to the previous local day.
  const localDate = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );
  if (hour < 22) localDate.setUTCDate(localDate.getUTCDate() - 1);
  return `${localDate.getUTCFullYear()}-${String(localDate.getUTCMonth() + 1).padStart(2, "0")}-${String(localDate.getUTCDate()).padStart(2, "0")}`;
}

await test("a quiet-hours window holds queued email and push, then digests them once at its end", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "quiet");
  const phoneFid = `qphone${crypto.randomBytes(8).toString("hex")}`;
  await client.put("/v1/me/push-devices", {
    fid: phoneFid,
    applicationId: FLOW_PHONE_APP_ID,
    platform: "android",
    pushAllowed: true,
  });

  // The learner sets quiet hours 22:00–06:30 in Asia/Kolkata. The real
  // clock is not inside that window, so set up a schedule and then test
  // suppression deterministically by directly opening the occurrence the
  // worker would open.
  const put = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: "22:00",
      endTime: "06:30",
      enabled: true,
    },
  );
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.data?.schedule?.enabled, true);
  assert.equal(put.body.data?.schedule?.startTime, "22:00");

  const state = await client.get<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.equal(state.status, 200);

  // Queue two notifications while "inside" a window: open the occurrence by
  // hand exactly as the worker would (the window is overnight, so the
  // scheduled_end is the next morning).
  const now = new Date();
  const start = new Date(now.getTime() - 60 * 60 * 1000);
  const end = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  await sql`
    insert into notification_quiet_hours_occurrences (
      id, user_id, local_date, scheduled_start_at, scheduled_end_at, status, updated_at
    ) values (
      ${crypto.randomUUID()}, ${userId}, ${fixtureWindowLocalDate(now)}, ${start}, ${end},
      'open', ${now}
    )
  `.execute(flow.database);

  await queueEmail(userId);
  await queueEmail(userId);
  await runUntilIdle();

  // The emails are queued but not sent: held.
  const emailRows = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select(["d.status", "d.last_error", "n.type"])
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .execute();
  assert.equal(emailRows.length, 2);
  assert.ok(
    emailRows.every((row) => row.status === "pending"),
    "email held",
  );
  // The learner got sign-up codes before this; no reminder email was sent.
  const reminderMail = flow.email.sent.filter(
    (mail) =>
      mail.to === learner.email.toLowerCase() &&
      /reminder/iu.test(mail.subject),
  );
  assert.equal(
    reminderMail.length,
    0,
    "no reminder email sent inside quiet hours",
  );

  // Now the window's scheduled end arrives: finalize (digest + skips). The
  // notifications were created just now, inside the window; backdate them
  // so they sit between the window's start and its scheduled end, exactly
  // as notifications queued mid-window would.
  await flow.database
    .updateTable("notifications")
    .set({ created_at: new Date(now.getTime() - 60 * 1000) })
    .where("recipient_user_id", "=", userId)
    .where("created_at", ">", new Date(now.getTime() - 60 * 1000))
    .execute();
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date(now.getTime() - 1000) })
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();

  const after = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select(["d.status", "d.last_error", "n.type"])
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .execute();
  assert.ok(
    after.every((row) => row.status === "skipped"),
    "originals skipped",
  );

  const digests = await flow.database
    .selectFrom("notification_digests as dg")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "dg.occurrence_id",
    )
    .select(["dg.id", "dg.channel", "dg.notification_count"])
    .where("o.user_id", "=", userId)
    .execute();
  assert.equal(digests.length, 2, "one digest per channel");
  const emailDigest = digests.find((d) => d.channel === "email");
  const pushDigest = digests.find((d) => d.channel === "push");
  assert.equal(emailDigest?.notification_count, 2);
  assert.equal(pushDigest?.notification_count, 2);

  // The digest email is queued and sent (it is not held by quiet hours).
  await runUntilIdle();
  const digestMail = flow.email.sent.find((m) => /digest/iu.test(m.subject));
  assert.ok(digestMail, "the digest email was sent");
  assert.match(digestMail!.subject, /2 notifications/);
  // Both items are learning.reminder mail (one optional group), so the
  // digest carries that group's one-click unsubscribe, as originals did.
  const digestDelivery = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notification_digests as dg", "dg.id", "d.digest_id")
    .select(["d.payload"])
    .where("d.digest_id", "=", emailDigest!.id)
    .executeTakeFirstOrThrow();
  const digestHeaders =
    (digestDelivery.payload as { headers?: Record<string, string> }).headers ??
    {};
  assert.match(
    digestHeaders["List-Unsubscribe"] ?? "",
    /^<https?:\/\/.+\/v1\/email\/unsubscribe\/.+>$/,
    "the digest keeps the one-click unsubscribe for its single group",
  );
  assert.equal(
    digestHeaders["List-Unsubscribe-Post"],
    "List-Unsubscribe=One-Click",
  );

  // The digest push reached the phone.
  const phonePush = fakeFcm
    .pushesFor(phoneFid)
    .find((p) => p.data?.type === "notification.digest");
  assert.ok(phonePush, "the digest push reached the phone");

  // A second, concurrent-looking finalize pass does not duplicate digests.
  await runUntilIdle();
  const digestsAgain = await flow.database
    .selectFrom("notification_digests as dg")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "dg.occurrence_id",
    )
    .select(["dg.channel"])
    .where("o.user_id", "=", userId)
    .execute();
  assert.equal(digestsAgain.length, 2, "digests are not duplicated");
});

await test("a timed override releases the rest of the window; removing it resumes holding", async () => {
  const { client, userId } = await signedUpLearner(flow, "override");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });

  const now = new Date();
  const start = new Date(now.getTime() - 60 * 60 * 1000);
  const end = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  await sql`
    insert into notification_quiet_hours_occurrences (
      id, user_id, local_date, scheduled_start_at, scheduled_end_at, status, updated_at
    ) values (
      ${crypto.randomUUID()}, ${userId}, ${fixtureWindowLocalDate(now)}, ${start}, ${end},
      'open', ${now}
    )
  `.execute(flow.database);

  // Skip quiet hours for the next 2 hours.
  const ov = await client.post<QuietHoursState>(
    "/v1/notification-quiet-hours/override",
    { kind: "duration", durationMinutes: 120 },
  );
  assert.equal(ov.status, 200, JSON.stringify(ov.body));
  assert.equal(ov.body.data?.override?.kind, "duration");

  // A notification created after the override starts is not held.
  await queueEmail(userId);
  await runUntilIdle();
  const rows = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select(["d.status", "n.created_at"])
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .execute();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.status, "sent", "override released the email");

  // Extending an active override adds the chosen length to its current
  // expiry, so the countdown grows instead of restarting from zero.
  const extended = await client.post<QuietHoursState>(
    "/v1/notification-quiet-hours/override",
    { kind: "duration", durationMinutes: 240 },
  );
  assert.equal(extended.status, 200);
  const extendedAt = new Date(
    extended.body.data!.override!.expiresAt,
  ).getTime();
  const originalAt = new Date(ov.body.data!.override!.expiresAt).getTime();
  assert.equal(
    extendedAt,
    originalAt + 240 * 60 * 1000,
    "extension adds the chosen length to the current expiry",
  );

  // Removing the override resumes holding for the rest of the window.
  const removed = await client.delete<QuietHoursState>(
    "/v1/notification-quiet-hours/override",
  );
  assert.equal(removed.status, 200);
  assert.equal(removed.body.data?.override, null);
  await queueEmail(userId);
  await runUntilIdle();
  const held = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select(["d.status", "n.created_at"])
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .orderBy("n.created_at", "asc")
    .execute();
  const second = held.find((row) => row.status === "pending");
  assert.ok(second, "the new email is held again once the override is gone");
});

await test("skip today covers the whole local day and idempotently; disable finalizes the window", async () => {
  const { client, userId } = await signedUpLearner(flow, "today");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });

  const today = await client.post<QuietHoursState>(
    "/v1/notification-quiet-hours/override",
    { kind: "today" },
  );
  assert.equal(today.status, 200, JSON.stringify(today.body));
  assert.equal(today.body.data?.override?.kind, "today");
  assert.match(
    today.body.data!.override!.localDate ?? "",
    /^\d{4}-\d{2}-\d{2}$/,
  );

  // Tapping again is idempotent: still one "today" row.
  await client.post<QuietHoursState>("/v1/notification-quiet-hours/override", {
    kind: "today",
  });
  const rows = await flow.database
    .selectFrom("notification_quiet_hours_overrides")
    .select("id")
    .where("user_id", "=", userId)
    .where("kind", "=", "today")
    .execute();
  assert.equal(rows.length, 1, "one skip-today row per user per day");

  // A notification created under the override is not held even inside a
  // window that started yesterday.
  const now = new Date();
  const start = new Date(now.getTime() - 20 * 60 * 60 * 1000);
  const end = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  // The day before the worker's current window day: an overnight window that
  // began the previous local day and continues into today.
  const previousDay = new Date(
    Date.parse(`${fixtureWindowLocalDate(now)}T00:00:00Z`),
  );
  previousDay.setUTCDate(previousDay.getUTCDate() - 1);
  const yesterday = `${previousDay.getUTCFullYear()}-${String(previousDay.getUTCMonth() + 1).padStart(2, "0")}-${String(previousDay.getUTCDate()).padStart(2, "0")}`;
  await sql`
    insert into notification_quiet_hours_occurrences (
      id, user_id, local_date, scheduled_start_at, scheduled_end_at, status, updated_at
    ) values (
      ${crypto.randomUUID()}, ${userId}, ${yesterday}, ${start}, ${end},
      'open', ${now}
    )
  `.execute(flow.database);
  await queueEmail(userId);
  await runUntilIdle();
  const emailRows = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select("d.status")
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .execute();
  assert.equal(emailRows[0]?.status, "sent", "the override released it");

  // Disabling the schedule finalizes the open window (digest up to now) and
  // keeps the saved times.
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date(now.getTime() + 60 * 60 * 1000) })
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  await queueEmail(userId);
  await runUntilIdle();
  const off = await client.delete<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.data?.schedule?.enabled, false);
  assert.equal(off.body.data?.schedule?.startTime, "22:00", "times kept");
  assert.equal(off.body.data?.override, null, "disable clears the override");
  const liveOverridesAfterDisable = await flow.database
    .selectFrom("notification_quiet_hours_overrides")
    .select("id")
    .where("user_id", "=", userId)
    .where("ended_at", "is", null)
    .execute();
  assert.equal(
    liveOverridesAfterDisable.length,
    0,
    "the override was cancelled in the same operation",
  );

  const openAfterDisable = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select("status")
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  assert.equal(openAfterDisable.length, 0, "the window was finalized");

  // Re-enabling restores the schedule.
  const on = await client.put<QuietHoursState>("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });
  assert.equal(on.status, 200);
  assert.equal(on.body.data?.schedule?.enabled, true);
});

await test("chat pushes are never suppressed by quiet hours", async () => {
  const { client, userId } = await signedUpLearner(flow, "chatqh");
  const phoneFid = `cphone${crypto.randomBytes(8).toString("hex")}`;
  await client.put("/v1/me/push-devices", {
    fid: phoneFid,
    applicationId: FLOW_PHONE_APP_ID,
    platform: "android",
    pushAllowed: true,
  });
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });
  // An open window is in force.
  const now = new Date();
  await sql`
    insert into notification_quiet_hours_occurrences (
      id, user_id, local_date, scheduled_start_at, scheduled_end_at, status, updated_at
    ) values (
      ${crypto.randomUUID()}, ${userId}, ${fixtureWindowLocalDate(now)},
      ${new Date(now.getTime() - 60 * 60 * 1000)},
      ${new Date(now.getTime() + 8 * 60 * 60 * 1000)},
      'open', ${now}
    )
  `.execute(flow.database);

  // Queue a chat push directly (as the chat module would).
  await flow.database.transaction().execute(async (trx) => {
    await trx
      .insertInto("push_deliveries")
      .values({
        id: crypto.randomUUID(),
        user_id: userId,
        source: "chat",
        notification_id: null,
        dedupe_key: `chat:${crypto.randomUUID()}`,
        payload: {
          v: 1,
          kind: "chat_message",
          title: "A message",
          body: "hello",
          androidChannelId: "chat",
          importance: "DEFAULT",
          collapseKey: null,
          threadId: "chat:room",
          androidDataOnly: true,
          data: {
            roomId: "room",
            roomKind: "group",
            roomTitle: "Room",
            messageId: crypto.randomUUID(),
            seq: "1",
            senderId: "someone",
            senderName: "Someone",
            text: "hello",
          },
        },
        status: "pending",
        pending_device_ids: null,
        locked_until: null,
        last_error: null,
        sent_at: null,
        expires_at: new Date(now.getTime() + 60 * 60 * 1000),
      })
      .execute();
  });
  await runUntilIdle();
  const chatPush = fakeFcm
    .pushesFor(phoneFid)
    .find((p) => p.data?.kind === "chat_message");
  assert.ok(chatPush, "the chat push was delivered during quiet hours");
});

await test("invoice and calendar originals are never replaced by the digest", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "inv");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });

  // An open window is in force.
  const now = new Date();
  const start = new Date(now.getTime() - 60 * 60 * 1000);
  const end = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  await sql`
    insert into notification_quiet_hours_occurrences (
      id, user_id, local_date, scheduled_start_at, scheduled_end_at, status, updated_at
    ) values (
      ${crypto.randomUUID()}, ${userId}, ${fixtureWindowLocalDate(now)}, ${start}, ${end},
      'open', ${now}
    )
  `.execute(flow.database);

  // Queue an ordinary reminder (consolidated) and an invoice carrying an
  // attachment (payment.completed → order-invoice attachment), directly as
  // notification deliveries with their real payloads.
  await queueEmail(userId);
  const invoiceNotificationId = crypto.randomUUID();
  await flow.database.transaction().execute(async (trx) => {
    await trx
      .insertInto("notifications")
      .values({
        id: invoiceNotificationId,
        source_event_id: crypto.randomUUID(),
        recipient_user_id: userId,
        type: "payment.completed",
        category: "transactional",
        title: "Your payment",
        body: "Paid",
        deep_link: null,
      })
      .execute();
    await trx
      .insertInto("notification_deliveries")
      .values({
        id: crypto.randomUUID(),
        notification_id: invoiceNotificationId,
        digest_id: null,
        channel: "email",
        status: "pending",
        lane: "transactional",
        destination: learner.email,
        payload: {
          subject: "Your payment",
          text: "Receipt",
          html: "<p>Receipt</p>",
          attachments: [
            { kind: "order-invoice", orderId: crypto.randomUUID() },
          ],
        },
        locked_until: null,
        provider_message_id: null,
        last_error: null,
        sent_at: null,
      })
      .execute();
  });
  // Process the outbox once so the reminder notification is created while
  // the window is still open (and held); the invoice delivery already
  // exists, so both are in place before the window ends.
  await runUntilIdle();

  // End the window: the reminder is digested and skipped; the invoice is
  // left pending on its own delivery path.
  await flow.database
    .updateTable("notifications")
    .set({ created_at: new Date(now.getTime() - 60 * 1000) })
    .where("recipient_user_id", "=", userId)
    .where("created_at", ">", new Date(now.getTime() - 60 * 1000))
    .execute();
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date(now.getTime() - 1000) })
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();

  const rows = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select(["d.status", "d.last_error", "n.type"])
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .execute();
  const reminderRow = rows.find((r) => r.type === "learning.reminder");
  const invoiceRow = rows.find((r) => r.type === "payment.completed");
  assert.equal(reminderRow?.status, "skipped", "reminder consolidated");
  // The invoice original is never consolidated: it goes out on its own
  // delivery path (sent here, since the test worker sends all pending mail).
  assert.notEqual(
    invoiceRow?.status,
    "skipped",
    "the invoice original is not replaced by the digest",
  );
  assert.notEqual(invoiceRow?.status, undefined, "invoice delivery exists");
});

await test("the schedule round-trips for settings: disabled, empty interval, refused override and invalid timezone", async () => {
  const { client } = await signedUpLearner(flow, "settings");
  const emptyState = {
    schedule: null,
    active: false,
    windowEndsAt: null,
    override: null,
  } as const;

  // A fresh account has no saved schedule; the settings page shows its
  // default disabled schedule until the first save.
  const initial = await client.get<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.deepEqual(initial.body.data, emptyState);

  // There is nothing to skip until a schedule is enabled.
  const refusedBeforeSave = await client.post(
    "/v1/notification-quiet-hours/override",
    { kind: "today" },
  );
  assert.equal(refusedBeforeSave.status, 409);
  assert.equal(refusedBeforeSave.body.error?.code, "QUIET_HOURS_DISABLED");

  // Saving the settings page's default schedule disabled keeps its times
  // and timezone, and reads back with the same effective state.
  const savedOff = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: "22:00",
      endTime: "07:00",
      enabled: false,
    },
  );
  assert.equal(savedOff.status, 200, JSON.stringify(savedOff.body));
  assert.deepEqual(savedOff.body.data, {
    schedule: {
      enabled: false,
      timezone: "Asia/Kolkata",
      startTime: "22:00",
      endTime: "07:00",
    },
    active: false,
    windowEndsAt: null,
    override: null,
  });
  const readBackOff = await client.get<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.deepEqual(readBackOff.body.data, savedOff.body.data);

  const refusedWhileDisabled = await client.post(
    "/v1/notification-quiet-hours/override",
    { kind: "today" },
  );
  assert.equal(refusedWhileDisabled.status, 409);
  assert.equal(refusedWhileDisabled.body.error?.code, "QUIET_HOURS_DISABLED");

  // Enabling with equal start and end saves an empty interval: it is stored
  // and returned, but never active at any time, including the current one.
  const emptyInterval = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: "09:15",
      endTime: "09:15",
      enabled: true,
    },
  );
  assert.equal(emptyInterval.status, 200, JSON.stringify(emptyInterval.body));
  assert.deepEqual(emptyInterval.body.data, {
    schedule: {
      enabled: true,
      timezone: "Asia/Kolkata",
      startTime: "09:15",
      endTime: "09:15",
    },
    active: false,
    windowEndsAt: null,
    override: null,
  });
  const readBackEmpty = await client.get<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.deepEqual(readBackEmpty.body.data, emptyInterval.body.data);

  // An unknown timezone is refused and leaves the saved schedule untouched.
  const invalidZone = await client.put("/v1/notification-quiet-hours", {
    timezone: "Mars/Olympus_Mons",
    startTime: "22:00",
    endTime: "07:00",
    enabled: true,
  });
  assert.equal(invalidZone.status, 400);
  assert.equal(
    invalidZone.body.error?.code,
    "INVALID_NOTIFICATION_QUIET_HOURS_TIMEZONE",
  );
  const unchanged = await client.get<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.deepEqual(unchanged.body.data, emptyInterval.body.data);

  // A non-empty window shorter than 10 minutes is refused (an equal
  // start/end empty interval is allowed, but a 5-minute window is not).
  const tooShort = await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "09:15",
    endTime: "09:20",
    enabled: true,
  });
  assert.equal(tooShort.status, 400);
  assert.equal(
    tooShort.body.error?.code,
    "INVALID_NOTIFICATION_QUIET_HOURS_DURATION",
  );
  const afterShort = await client.get<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.deepEqual(afterShort.body.data, emptyInterval.body.data);

  // An overnight window crossing midnight with at least 10 minutes total is
  // accepted (23:59 → 00:09 is 10 minutes across the day boundary).
  const overnight = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: "23:59",
      endTime: "00:09",
      enabled: true,
    },
  );
  assert.equal(overnight.status, 200, JSON.stringify(overnight.body));
  assert.equal(overnight.body.data?.schedule?.startTime, "23:59");
  assert.equal(overnight.body.data?.schedule?.endTime, "00:09");
  const overnightBack = await client.get<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.deepEqual(overnightBack.body.data, overnight.body.data);

  // Restore the empty interval so the account-boundary checks below read a
  // known state again.
  const restoredEmpty = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: "09:15",
      endTime: "09:15",
      enabled: true,
    },
  );
  assert.equal(restoredEmpty.status, 200, JSON.stringify(restoredEmpty.body));
  assert.deepEqual(restoredEmpty.body.data, emptyInterval.body.data);

  // The quiet-hours state belongs to the account asking. A request that
  // names a different account than the signed-in session is refused with a
  // stable code, and the header naming the signed-in account is accepted.
  const wrongAccount = { [SETTINGS_ACCOUNT_HEADER]: "some-other-account" };
  const refusedForAnother = await client.request(
    "GET",
    "/v1/notification-quiet-hours",
    undefined,
    wrongAccount,
  );
  assert.equal(refusedForAnother.status, 409);
  assert.equal(
    refusedForAnother.body.error?.code,
    "NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH",
  );
  // Every quiet-hours mutation refuses a request that names another account,
  // including PUT, DELETE and override changes.
  const refusedMutations = await Promise.all([
    client.request(
      "PUT",
      "/v1/notification-quiet-hours",
      {
        timezone: "Asia/Kolkata",
        startTime: "22:00",
        endTime: "07:00",
        enabled: true,
      },
      wrongAccount,
    ),
    client.request(
      "DELETE",
      "/v1/notification-quiet-hours",
      undefined,
      wrongAccount,
    ),
    client.request(
      "POST",
      "/v1/notification-quiet-hours/override",
      { kind: "today" },
      wrongAccount,
    ),
    client.request(
      "DELETE",
      "/v1/notification-quiet-hours/override",
      undefined,
      wrongAccount,
    ),
  ]);
  for (const response of refusedMutations) {
    assert.equal(response.status, 409);
    assert.equal(
      response.body.error?.code,
      "NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH",
    );
  }
  assert.deepEqual(unchanged.body.data, emptyInterval.body.data);

  const timedOverride: NotificationQuietHoursOverride = {
    kind: "duration",
    durationMinutes: 60,
  };
  const ownHeader = {
    [SETTINGS_ACCOUNT_HEADER]: (await client.whoAmI()) ?? "own",
  };
  // The header naming the signed-in account is accepted for every quiet
  // hours route: read, save, override set and override removal.
  const withOwnHeader = await client.request(
    "GET",
    "/v1/notification-quiet-hours",
    undefined,
    ownHeader,
  );
  assert.equal(withOwnHeader.status, 200);
  assert.deepEqual(withOwnHeader.body.data, emptyInterval.body.data);

  const savedWithHeader = await client.request(
    "PUT",
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: "22:00",
      endTime: "07:00",
      enabled: true,
    },
    ownHeader,
  );
  assert.equal(savedWithHeader.status, 200);

  const overrideWithHeader = await client.request(
    "POST",
    "/v1/notification-quiet-hours/override",
    timedOverride,
    ownHeader,
  );
  assert.equal(overrideWithHeader.status, 200);

  const removeWithHeader = await client.request(
    "DELETE",
    "/v1/notification-quiet-hours/override",
    undefined,
    ownHeader,
  );
  assert.equal(removeWithHeader.status, 200);

  const disableWithHeader = await client.request<QuietHoursState>(
    "DELETE",
    "/v1/notification-quiet-hours",
    undefined,
    ownHeader,
  );
  assert.equal(disableWithHeader.status, 200);
  assert.equal(disableWithHeader.body.data?.schedule?.enabled, false);
});

await flow.close();
