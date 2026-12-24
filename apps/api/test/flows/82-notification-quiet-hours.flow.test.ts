/**
 * Recurring daily notification quiet hours, through the real API and worker:
 * a learner sets a daily window in their timezone; email and app pushes
 * queued inside it are held at claim time; when the window ends, one digest
 * per channel (email and push) is built from the unread held originals, the
 * originals are skipped, and a second finalizer pass never duplicates the
 * digest; "skip today" and timed overrides release the rest of the window;
 * turning the schedule off finalizes it immediately; chat pushes wait too,
 * then ring once per chat; security notices and in-app notifications are
 * never held.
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
import type { Json } from "@veolms/database";
import { SETTINGS_ACCOUNT_HEADER } from "@veolms/contracts";

import { config } from "../../src/config.ts";
import { createOutboxService } from "../../src/events/outbox.service.ts";
import { createSessionService } from "../../src/modules/auth/index.ts";
import { createInvoiceService } from "../../src/modules/commerce/invoices/invoice.service.ts";
import { createInvoiceAttachmentResolver } from "../../src/modules/commerce/invoices/invoice-email-attachment.ts";
import { createWorkshopInviteBuilder } from "../../src/modules/workshops/workshop-invites.ts";
import {
  createNotificationProcessor,
  createPushPipeline,
} from "../../src/modules/notifications/index.ts";
import {
  currentWindowForSchedule,
  listHeldEmailNotifications,
  skipHeldEmailDeliveries,
  todayOverrideCoverage,
} from "../../src/modules/notifications/notification-quiet-hours.repository.ts";
import { claimEmailDeliveries } from "../../src/modules/notifications/notifications.repository.ts";
import { claimPushDeliveries } from "../../src/modules/notifications/push/push-deliveries.repository.ts";
import { createChatPushSource } from "../../src/modules/chat/index.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
// See 16-web-push: earlier files' codes are moved a day back.
await sql`
  update otp_codes set created_at = created_at - interval '25 hours'
  where identifier = ${FLOW_ADMIN.email}
`.execute(flow.database);
const admin = await signedInAdmin(flow);

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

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

function makeWorker(
  groupMaxMembers: number = config.CHAT_PUSH_GROUP_MAX_MEMBERS,
  /** Runs after a held chat's push was chosen, before it is released. */
  afterPick?: () => Promise<void>,
) {
  const chat = createChatPushSource({
    database: flow.database,
    groupMaxMembers,
  });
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
    chat: {
      ...chat,
      async pickHeldPush(input) {
        const picked = await chat.pickHeldPush(input);
        await afterPick?.();
        return picked;
      },
    },
    calendarInvites: createWorkshopInviteBuilder({
      database: flow.database,
      from: config.EMAIL_FROM,
    }),
    attachments: createInvoiceAttachmentResolver(
      createInvoiceService({ database: flow.database }),
    ),
    handlers: { listActiveCourseRecipientUserIds: async () => [] },
    recipients: {
      findRecipient: async (userId) => {
        const user = await flow.database
          .selectFrom("users")
          .select(["id", "email", "is_deleted", "calendar_invites"])
          .where("id", "=", userId)
          .executeTakeFirst();
        return user
          ? {
              id: user.id,
              email: user.email,
              isDeleted: user.is_deleted,
              calendarInvites: user.calendar_invites,
            }
          : undefined;
      },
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

async function insertPendingEmail(
  userId: string,
  options: {
    notificationId?: string;
    type?: string;
    title?: string;
    subject?: string;
    destination?: string | null;
    lane?: "bulk" | "transactional";
    payload?: Record<string, unknown>;
    createdAt?: Date;
    nextAttemptAt?: Date;
  } = {},
): Promise<{ notificationId: string; deliveryId: string }> {
  const notificationId = options.notificationId ?? crypto.randomUUID();
  const deliveryId = crypto.randomUUID();
  await flow.database.transaction().execute(async (trx) => {
    await trx
      .insertInto("notifications")
      .values({
        id: notificationId,
        source_event_id: crypto.randomUUID(),
        recipient_user_id: userId,
        type: options.type ?? "learning.reminder",
        category: "learning",
        title: options.title ?? "Notice",
        body: "Body",
        deep_link: null,
        ...(options.createdAt ? { created_at: options.createdAt } : {}),
      })
      .execute();
    await trx
      .insertInto("notification_deliveries")
      .values({
        id: deliveryId,
        notification_id: notificationId,
        digest_id: null,
        channel: "email",
        status: "pending",
        lane: options.lane ?? "bulk",
        destination: options.destination ?? null,
        payload: (options.payload ?? {
          subject: options.subject ?? "Notice",
          text: `Body for ${options.subject ?? "Notice"}`,
          html: "<p>Body</p>",
        }) as Json,
        locked_until: null,
        provider_message_id: null,
        last_error: null,
        sent_at: null,
      })
      .execute();
    if (options.nextAttemptAt) {
      await trx
        .updateTable("notification_deliveries")
        .set({ next_attempt_at: options.nextAttemptAt })
        .where("id", "=", deliveryId)
        .execute();
    }
  });
  return { notificationId, deliveryId };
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

/**
 * Ensures one open occurrence for the learner with the requested bounds: a
 * schedule PUT can already have opened one, so reuse and adjust that row
 * instead of inserting a second open occurrence (the one-open-user index).
 */
async function ensureOpenOccurrenceFixture(
  userId: string,
  bounds: { start: Date; end: Date; localDate?: string },
): Promise<void> {
  const now = new Date();
  const localDate = bounds.localDate ?? fixtureWindowLocalDate(now);
  const existing = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select("id")
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirst();
  if (existing) {
    await flow.database
      .updateTable("notification_quiet_hours_occurrences")
      .set({
        local_date: sql<Date>`${localDate}::date`,
        scheduled_start_at: bounds.start,
        scheduled_end_at: bounds.end,
        updated_at: now,
      })
      .where("id", "=", existing.id)
      .execute();
    return;
  }
  await sql`
    insert into notification_quiet_hours_occurrences (
      id, user_id, local_date, scheduled_start_at, scheduled_end_at, status, updated_at
    ) values (
      ${crypto.randomUUID()}, ${userId}, ${localDate}, ${bounds.start}, ${bounds.end},
      'open', ${now}
    )
  `.execute(flow.database);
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
  await ensureOpenOccurrenceFixture(userId, { start, end });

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
  const skippedOriginals = await flow.database
    .selectFrom("notification_deliveries")
    .select(["replaced_by_digest_id"])
    .where("channel", "=", "email")
    .where("status", "=", "skipped")
    .where("notification_id", "is not", null)
    .where(
      "notification_id",
      "in",
      await flow.database
        .selectFrom("notifications")
        .select("id")
        .where("recipient_user_id", "=", userId)
        .execute()
        .then((rows) => rows.map((row) => row.id)),
    )
    .execute();
  assert.equal(skippedOriginals.length, 2);
  assert.ok(
    skippedOriginals.every(
      (row) => row.replaced_by_digest_id === emailDigest?.id,
    ),
    "skipped originals point at the digest that replaced them",
  );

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
  await ensureOpenOccurrenceFixture(userId, { start, end });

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
  const cancelledOverride = await flow.database
    .selectFrom("notification_quiet_hours_overrides")
    .select(["starts_at", "ended_at"])
    .where("user_id", "=", userId)
    .where("kind", "=", "duration")
    .executeTakeFirstOrThrow();
  assert.ok(cancelledOverride.ended_at);
  assert.ok(
    cancelledOverride.ended_at.getTime() >=
      cancelledOverride.starts_at.getTime(),
    "cancellation never ends before the override starts",
  );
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

await test("skip today covers the whole local day and idempotently; disable finalizes the window", async (t) => {
  const { client, userId } = await signedUpLearner(flow, "today");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });

  // Freeze only the two override requests on one instant so both resolve the
  // same Kolkata local day even when the test reaches local midnight.
  const frozenNow = new Date();
  t.mock.timers.enable({ apis: ["Date"], now: frozenNow.getTime() });
  try {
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
    await client.post<QuietHoursState>(
      "/v1/notification-quiet-hours/override",
      {
        kind: "today",
      },
    );
    const rows = await flow.database
      .selectFrom("notification_quiet_hours_overrides")
      .select("id")
      .where("user_id", "=", userId)
      .where("kind", "=", "today")
      .execute();
    assert.equal(rows.length, 1, "one skip-today row per user per day");
  } finally {
    t.mock.timers.reset();
  }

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
  await ensureOpenOccurrenceFixture(userId, {
    start,
    end,
    localDate: yesterday,
  });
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

await test("chat stays silent in quiet hours, then each chat rings once for its newest unread message", async () => {
  const sender = await signedUpLearner(flow, "qhsender");
  const reader = await signedUpLearner(flow, "qhreader");
  const phoneFid = `cphone${crypto.randomBytes(8).toString("hex")}`;
  ok(
    await reader.client.put("/v1/me/push-devices", {
      fid: phoneFid,
      applicationId: FLOW_PHONE_APP_ID,
      platform: "android",
      pushAllowed: true,
    }),
  );
  const openRoom = async (title: string) => {
    const course = await createCourse(flow, { title, pricing: "free" });
    await enrollForFree(sender.client, course);
    await enrollForFree(reader.client, course);
    const { room } = ok<{ room: { id: string } }>(
      await admin.post(`/v1/chat/courses/${course.id}/room`),
    );
    ok(
      await admin.patch(`/v1/chat/rooms/${room.id}/settings`, {
        postingPolicy: "everyone",
      }),
    );
    return { id: room.id, courseId: course.id };
  };
  const unread = await openRoom("Quiet Unread Course");
  const readElsewhere = await openRoom("Quiet Read Course");
  const left = await openRoom("Quiet Left Course");
  for (const { client } of [sender, reader])
    ok(await client.get("/v1/chat/rooms"));
  const send = async (roomId: string, body: string) =>
    ok<{ message: { seq: number } }>(
      await sender.client.post(`/v1/chat/rooms/${roomId}/messages`, {
        clientId: crypto.randomUUID(),
        body,
      }),
      201,
    ).message.seq;
  const rung = () =>
    fakeFcm
      .pushesFor(phoneFid)
      .filter((push) => push.data.kind === "chat_message")
      .map((push) => `${push.data.roomId}:${push.data.seq}`);

  const now = new Date();
  await ensureOpenOccurrenceFixture(reader.userId, {
    start: new Date(now.getTime() - 60 * 60 * 1000),
    end: new Date(now.getTime() + 8 * 60 * 60 * 1000),
  });
  await send(unread.id, "First");
  const newest = await send(unread.id, "Second");
  const deleted = await send(unread.id, "Oops");
  const read = await send(readElsewhere.id, "Read this on the laptop");
  await send(left.id, "Refunded before the morning");
  await runUntilIdle();
  assert.deepEqual(rung(), [], "nothing rings in quiet hours");

  // The schedule is moved to start after those messages: still silent.
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_start_at: new Date() })
    .where("user_id", "=", reader.userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();
  assert.deepEqual(rung(), [], "a changed schedule does not ring tonight");

  // Overnight: one message is edited, one deleted, one chat read, one left.
  ok(
    await sender.client.patch(
      `/v1/chat/rooms/${unread.id}/messages/${newest}`,
      { body: "Second, corrected" },
    ),
  );
  ok(
    await sender.client.delete(
      `/v1/chat/rooms/${unread.id}/messages/${deleted}`,
    ),
  );
  await flow.database
    .updateTable("chat_members")
    .set({ last_read_seq: read })
    .where("room_id", "=", readElsewhere.id)
    .where("user_id", "=", reader.userId)
    .execute();
  await flow.database
    .updateTable("chat_members")
    .set({ state: "left" })
    .where("room_id", "=", left.id)
    .where("user_id", "=", reader.userId)
    .execute();
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date() })
    .where("user_id", "=", reader.userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();
  assert.deepEqual(rung(), [`${unread.id}:${newest}`]);
  assert.equal(
    fakeFcm
      .pushesFor(phoneFid)
      .find((push) => push.data.kind === "chat_message")?.data.text,
    "Second, corrected",
  );

  // Outside quiet hours chat rings at once again.
  const later = await send(unread.id, "Good morning");
  await runUntilIdle();
  assert.deepEqual(rung().slice(1), [`${unread.id}:${later}`]);

  // Held, then quiet hours skipped and a newer one rings: the older one
  // does not ring after it in the morning.
  await ensureOpenOccurrenceFixture(reader.userId, {
    start: new Date(Date.now() - 1000),
    end: new Date(now.getTime() + 8 * 60 * 60 * 1000),
    localDate: "2026-01-01",
  });
  await send(unread.id, "Held");
  await runUntilIdle();
  await flow.database
    .insertInto("notification_quiet_hours_overrides")
    .values({
      id: crypto.randomUUID(),
      user_id: reader.userId,
      kind: "duration",
      local_date: null,
      starts_at: new Date(),
      expires_at: new Date(Date.now() + 60 * 60 * 1000),
      ended_at: null,
      updated_at: new Date(),
    })
    .execute();
  const during = await send(unread.id, "While skipped");
  await runUntilIdle();
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date() })
    .where("user_id", "=", reader.userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();
  assert.deepEqual(rung().slice(2), [`${unread.id}:${during}`]);
});

await test("a held chat push follows what changed overnight: a large group, edits, a new emoji, hidden and cleared messages", async () => {
  const sender = await signedUpLearner(flow, "ovsender");
  const reader = await signedUpLearner(flow, "ovreader");
  const friend = await signedUpLearner(flow, "ovfriend");
  const blocked = await signedUpLearner(flow, "ovblocked");
  const phoneFid = `ophone${crypto.randomBytes(8).toString("hex")}`;
  ok(
    await reader.client.put("/v1/me/push-devices", {
      fid: phoneFid,
      applicationId: FLOW_PHONE_APP_ID,
      platform: "android",
      pushAllowed: true,
    }),
  );
  const openRoom = async (title: string) => {
    const course = await createCourse(flow, { title, pricing: "free" });
    await enrollForFree(sender.client, course);
    await enrollForFree(reader.client, course);
    await enrollForFree(friend.client, course);
    await enrollForFree(blocked.client, course);
    const { room } = ok<{ room: { id: string } }>(
      await admin.post(`/v1/chat/courses/${course.id}/room`),
    );
    ok(
      await admin.patch(`/v1/chat/rooms/${room.id}/settings`, {
        postingPolicy: "everyone",
      }),
    );
    return room.id;
  };
  const grown = await openRoom("Overnight Grown Course");
  const mentioned = await openRoom("Overnight Mention Course");
  const edited = await openRoom("Overnight Edited Course");
  const cleared = await openRoom("Overnight Cleared Course");
  const hidden = await openRoom("Overnight Hidden Course");
  const changed = await openRoom("Overnight Emoji Course");
  const shared = await openRoom("Overnight Two Reactions Course");
  const old = await openRoom("Overnight Old Reaction Course");
  for (const { client } of [sender, reader, friend, blocked])
    ok(await client.get("/v1/chat/rooms"));
  const send = async (
    from: typeof sender,
    roomId: string,
    body: string,
    mentions: string[] = [],
  ) =>
    ok<{ message: { seq: number } }>(
      await from.client.post(`/v1/chat/rooms/${roomId}/messages`, {
        clientId: crypto.randomUUID(),
        body,
        mentions,
      }),
      201,
    ).message.seq;
  const react = async (
    roomId: string,
    seq: number,
    emoji: string | null = "👍",
    from = sender,
  ) =>
    ok(
      await from.client.put(
        `/v1/chat/rooms/${roomId}/messages/${seq}/reaction`,
        { emoji },
      ),
    );

  await ensureOpenOccurrenceFixture(reader.userId, {
    start: new Date(Date.now() - 60 * 60 * 1000),
    end: new Date(Date.now() + 8 * 60 * 60 * 1000),
  });
  await send(sender, grown, "Anyone here?");
  await send(sender, mentioned, "Can you help?", [reader.userId]);
  const own = await send(reader, edited, "My answer");
  await react(edited, own);
  await react(cleared, await send(reader, cleared, "My old answer"));
  const gone = await send(reader, hidden, "Hidden by me");
  await react(hidden, gone);
  const note = await send(reader, changed, "My note");
  await react(changed, note);
  const liked = await send(reader, shared, "My joke");
  await react(shared, liked);
  const past = await send(reader, old, "My old joke");
  await react(old, past);
  await runUntilIdle();
  const held = await flow.database
    .selectFrom("push_deliveries")
    .select("id")
    .where("user_id", "=", reader.userId)
    .where("source", "=", "chat")
    .where("status", "=", "pending")
    .execute();
  assert.equal(held.length, 8, "all eight wait for the end of quiet hours");

  ok(
    await reader.client.patch(`/v1/chat/rooms/${edited}/messages/${own}`, {
      body: "My better answer",
    }),
  );
  ok(await reader.client.post(`/v1/chat/rooms/${cleared}/clear`, {}));
  ok(
    await reader.client.delete(
      `/v1/chat/rooms/${hidden}/messages/${gone}?for=me`,
    ),
  );
  await react(changed, note, "🎉");
  // A second person reacts, then the first takes theirs back.
  await react(shared, liked, "😂", friend);
  // The newest reaction is from someone the reader blocked.
  await react(shared, liked, "🙄", blocked);
  await flow.database
    .insertInto("chat_user_blocks")
    .values({ blocker_id: reader.userId, blocked_id: blocked.userId })
    .execute();
  await react(shared, liked, null);
  // Only a reaction from last week is left: that one is not news.
  await react(old, past, "👏", friend);
  await flow.database
    .updateTable("chat_reactions")
    .set({ created_at: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) })
    .where("room_id", "=", old)
    .where("user_id", "=", friend.userId)
    .execute();
  await react(old, past, null);
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date() })
    .where("user_id", "=", reader.userId)
    .where("status", "=", "open")
    .execute();
  // The groups are now over the size where only @mentions are pushed.
  await runUntilIdle(makeWorker(1));
  assert.deepEqual(
    fakeFcm
      .pushesFor(phoneFid)
      .filter((push) => push.data.kind === "chat_message")
      .map((push) => push.data.text)
      .sort(),
    [
      "Can you help?",
      "Reacted 🎉 to: My note",
      "Reacted 😂 to: My joke",
      "Reacted 👍 to: My better answer",
    ].sort(),
  );
});

await test("quiet hours that begin while a held chat is being released keep it held", async () => {
  const sender = await signedUpLearner(flow, "rcsender");
  const reader = await signedUpLearner(flow, "rcreader");
  const phoneFid = `rphone${crypto.randomBytes(8).toString("hex")}`;
  ok(
    await reader.client.put("/v1/me/push-devices", {
      fid: phoneFid,
      applicationId: FLOW_PHONE_APP_ID,
      platform: "android",
      pushAllowed: true,
    }),
  );
  const course = await createCourse(flow, {
    title: "Quiet Race Course",
    pricing: "free",
  });
  await enrollForFree(sender.client, course);
  await enrollForFree(reader.client, course);
  const { room } = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  );
  ok(
    await admin.patch(`/v1/chat/rooms/${room.id}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  for (const { client } of [sender, reader])
    ok(await client.get("/v1/chat/rooms"));
  const rung = () =>
    fakeFcm
      .pushesFor(phoneFid)
      .filter((push) => push.data.kind === "chat_message").length;
  const endWindow = () =>
    flow.database
      .updateTable("notification_quiet_hours_occurrences")
      .set({ scheduled_end_at: new Date() })
      .where("user_id", "=", reader.userId)
      .where("status", "=", "open")
      .execute();

  await ensureOpenOccurrenceFixture(reader.userId, {
    start: new Date(Date.now() - 60 * 60 * 1000),
    end: new Date(Date.now() + 8 * 60 * 60 * 1000),
  });
  ok(
    await sender.client.post(`/v1/chat/rooms/${room.id}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Good night",
    }),
    201,
  );
  await runUntilIdle();
  await endWindow();
  let started = false;
  await runUntilIdle(
    makeWorker(undefined, async () => {
      if (started) return;
      started = true;
      await ensureOpenOccurrenceFixture(reader.userId, {
        start: new Date(),
        end: new Date(Date.now() + 60 * 60 * 1000),
        localDate: "2026-01-01",
      });
    }),
  );
  assert.ok(started, "the chat was being released");
  assert.equal(rung(), 0, "the new quiet hours are silent too");
  await endWindow();
  await runUntilIdle();
  assert.equal(rung(), 1, "it rings once when they end");
});

await test("security notices come through quiet hours at once; ordinary ones wait", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "urgent");
  const phoneFid = `uphone${crypto.randomBytes(8).toString("hex")}`;
  ok(
    await client.put("/v1/me/push-devices", {
      fid: phoneFid,
      applicationId: FLOW_PHONE_APP_ID,
      platform: "android",
      pushAllowed: true,
    }),
  );
  const now = new Date();
  await ensureOpenOccurrenceFixture(userId, {
    start: new Date(now.getTime() - 60 * 60 * 1000),
    end: new Date(now.getTime() + 8 * 60 * 60 * 1000),
  });
  await queueEmail(userId);
  await flow.database.transaction().execute(async (trx) => {
    await outbox.publish(trx, {
      type: "auth.passkey_added",
      version: 1,
      dedupeKey: `auth.passkey_added:${crypto.randomUUID()}`,
      occurredAt: now,
      payload: { recipientUserId: userId, passkeyId: crypto.randomUUID() },
    });
  });
  await runUntilIdle();

  const emails = await flow.database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select(["n.type", "d.status"])
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .orderBy("n.type")
    .execute();
  assert.deepEqual(emails, [
    { type: "auth.passkey_added", status: "sent" },
    { type: "learning.reminder", status: "pending" },
  ]);
  assert.ok(
    flow.email.sent.some(
      (mail) =>
        mail.to === learner.email.toLowerCase() &&
        /passkey/iu.test(mail.subject),
    ),
  );
  assert.deepEqual(
    fakeFcm.pushesFor(phoneFid).map((push) => push.data.type),
    ["auth.passkey_added"],
  );
});

await test("skipping quiet hours after midnight skips only the night under way", async () => {
  const { client } = await signedUpLearner(flow, "midnight");
  // The zone where it is between 00:00 and 01:00 right now.
  const utcHour = new Date().getUTCHours();
  const timezone =
    utcHour === 0
      ? "Etc/GMT"
      : utcHour <= 12
        ? `Etc/GMT+${utcHour}`
        : `Etc/GMT-${24 - utcHour}`;
  const saved = ok<QuietHoursState>(
    await client.put("/v1/notification-quiet-hours", {
      timezone,
      startTime: "22:00",
      endTime: "07:00",
      enabled: true,
    }),
  );
  assert.ok(saved.active);
  const skipped = ok<QuietHoursState>(
    await client.post("/v1/notification-quiet-hours/override", {
      kind: "today",
    }),
  );
  assert.equal(
    skipped.override?.expiresAt,
    saved.windowEndsAt,
    "tonight's quiet hours still start",
  );
});

await test("invoice and calendar originals are never replaced by the digest", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "inv");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "02:00",
    endTime: "03:00",
    enabled: true,
  });

  // An open window is in force.
  const now = new Date();
  const start = new Date(now.getTime() - 60 * 60 * 1000);
  const end = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  await ensureOpenOccurrenceFixture(userId, { start, end });

  // Valid fixtures for the worker's real resolvers: a paid order for the
  // invoice PDF and a published workshop with a session for the invite.
  const orderId = crypto.randomUUID();
  await flow.database
    .insertInto("orders")
    .values({
      id: orderId,
      order_number: `ORD-QUIET-${crypto.randomBytes(4).toString("hex")}`,
      user_id: userId,
      status: "paid",
      currency: "INR",
      country: "IN",
      subtotal_amount: 10000,
      discount_amount: 0,
      tax_amount: 0,
      total_amount: 10000,
      after_commission_amount: 10000,
      settlement_amount: null,
      settlement_currency: null,
      coupon_id: null,
      idempotency_key: `quiet-order-${orderId}`,
      expires_at: new Date(now.getTime() + 60 * 60 * 1000),
      paid_at: now,
      invoice_number: null,
      invoice_pdf_key: null,
      gstin: null,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
    })
    .execute();
  const workshopId = crypto.randomUUID();
  await flow.database
    .insertInto("workshops")
    .values({
      id: workshopId,
      slug: `quiet-workshop-${crypto.randomBytes(4).toString("hex")}`,
      title: "Quiet hours workshop",
      summary: "Workshop for the calendar invite",
      description: null,
      cover_media_id: null,
      cover_url: null,
      host_user_id: userId,
      status: "published",
      course_id: null,
      price_minor: null,
      currency: "INR",
      capacity: null,
      resources: "[]",
      cancel_reason: null,
      created_by: userId,
      published_at: now,
      cancelled_at: null,
      deleted_at: null,
    })
    .execute();
  await flow.database
    .insertInto("workshop_sessions")
    .values({
      id: crypto.randomUUID(),
      workshop_id: workshopId,
      position: 0,
      title: "Session 1",
      starts_at: new Date(now.getTime() + 60 * 60 * 1000),
      ends_at: new Date(now.getTime() + 2 * 60 * 60 * 1000),
      time_zone: "Asia/Kolkata",
      join_url_encrypted: null,
      passcode: null,
      recording_media_id: null,
      recording_ready_at: null,
    })
    .execute();
  await flow.database
    .insertInto("order_items")
    .values({
      id: crypto.randomUUID(),
      order_id: orderId,
      item_type: "workshop",
      course_id: null,
      bundle_id: null,
      quiz_pricing_id: null,
      workshop_id: workshopId,
      title_snapshot: "Quiet hours workshop",
      unit_price: 10000,
      discount_amount: 0,
      tax_amount: 0,
      final_amount: 10000,
      voluntary_amount: null,
      credited_order_item_ids: null,
      hsn_sac_code: null,
      tax_rate_percent: 0,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
    })
    .execute();
  await flow.database
    .updateTable("users")
    .set({ calendar_invites: true })
    .where("id", "=", userId)
    .execute();

  // Queue an ordinary reminder (consolidated), an invoice carrying an
  // attachment (payment.completed → order-invoice attachment) and a calendar
  // invite, directly as notification deliveries with their real payloads.
  await queueEmail(userId);
  const invoice = await insertPendingEmail(userId, {
    type: "payment.completed",
    title: "Your payment",
    subject: "Your payment",
    destination: learner.email,
    lane: "transactional",
    payload: {
      subject: "Your payment",
      text: "Receipt body",
      html: "<p>Receipt</p>",
      attachments: [{ kind: "order-invoice", orderId }],
    },
  });
  const calendar = await insertPendingEmail(userId, {
    type: "workshop.updated",
    title: "Workshop time changed",
    subject: "Calendar update",
    destination: learner.email,
    lane: "transactional",
    payload: {
      subject: "Calendar update",
      text: "Calendar update body",
      html: "<p>Calendar update</p>",
      calendar: {
        kind: "workshop-invite",
        workshopId,
        method: "REQUEST",
      },
    },
  });
  // Process the outbox once so the reminder notification is created while
  // the window is still open (and held); the invoice and calendar deliveries
  // already exist, so all three are in place before the window ends.
  await runUntilIdle();

  // End the window: the reminder is digested and skipped; invoice and
  // calendar originals stay on their own delivery paths.
  await flow.database
    .updateTable("notifications")
    .set({ created_at: new Date(now.getTime() - 60 * 1000) })
    .where("recipient_user_id", "=", userId)
    .where("created_at", ">", new Date(now.getTime() - 60 * 1000))
    .execute();
  // Turn the saved schedule off directly so finalizing this synthetic
  // expiry cannot reopen the real 02:00–03:00 window from the wall clock.
  await flow.database
    .updateTable("notification_quiet_hours_schedules")
    .set({ enabled: false })
    .where("user_id", "=", userId)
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
    .select(["d.id", "d.status", "d.last_error", "n.type"])
    .where("n.recipient_user_id", "=", userId)
    .where("d.channel", "=", "email")
    .execute();
  const reminderRow = rows.find((r) => r.type === "learning.reminder");
  const invoiceRow = rows.find((r) => r.type === "payment.completed");
  const calendarRow = rows.find((r) => r.type === "workshop.updated");
  assert.equal(reminderRow?.status, "skipped", "reminder consolidated");
  // The invoice and calendar originals are never consolidated: they go out
  // on their own delivery paths (sent here, since the test worker sends all
  // pending mail).
  assert.equal(invoiceRow?.status, "sent", "invoice original delivered");
  assert.equal(calendarRow?.status, "sent", "calendar original delivered");
  assert.notEqual(invoiceRow?.id, calendarRow?.id);
  const invoicePayload = await flow.database
    .selectFrom("notification_deliveries")
    .select("payload")
    .where("id", "=", invoice.deliveryId)
    .executeTakeFirstOrThrow();
  assert.ok(
    Array.isArray(
      (invoicePayload.payload as { attachments?: unknown[] }).attachments,
    ),
    "invoice delivery keeps its attachment payload",
  );
  const calendarPayload = await flow.database
    .selectFrom("notification_deliveries")
    .select("payload")
    .where("id", "=", calendar.deliveryId)
    .executeTakeFirstOrThrow();
  assert.ok(
    (calendarPayload.payload as { calendar?: unknown }).calendar,
    "calendar delivery keeps its invite payload",
  );
  const invoiceMail = flow.email.sent.find(
    (mail) =>
      mail.to === learner.email.toLowerCase() &&
      mail.subject === "Your payment",
  );
  const calendarMail = flow.email.sent.find(
    (mail) =>
      mail.to === learner.email.toLowerCase() &&
      mail.subject === "Calendar update",
  );
  assert.match(invoiceMail?.text ?? "", /Receipt body/);
  assert.match(calendarMail?.text ?? "", /Calendar update body/);
  assert.ok(
    invoiceMail?.attachments.some(
      (attachment) =>
        /^invoice-/u.test(attachment.filename) &&
        attachment.contentType === "application/pdf",
    ),
    "the invoice email carries the order's invoice attachment",
  );
  assert.ok(
    calendarMail?.calendar,
    "the calendar email carries the workshop invitation",
  );
  assert.ok(
    !/Calendar update body|Receipt body/u.test(
      flow.email.sent.find((mail) => /digest/iu.test(mail.subject))?.text ?? "",
    ),
    "the digest carries neither attachment original",
  );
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
  // Compare the saved schedule, then check the effective state separately:
  // the live window can change with the real clock between the two reads.
  assert.deepEqual(
    overnightBack.body.data?.schedule,
    overnight.body.data?.schedule,
  );
  assert.equal(overnightBack.body.data?.override, null);
  assert.equal(typeof overnightBack.body.data?.active, "boolean");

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

await test("digest uses the stored destination and recovery never follows an email change", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "dest");
  const originalEmail = learner.email.toLowerCase();
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });
  const now = new Date();
  await ensureOpenOccurrenceFixture(userId, {
    start: new Date(now.getTime() - 60 * 60 * 1000),
    end: new Date(now.getTime() + 8 * 60 * 60 * 1000),
  });
  await queueEmail(userId);
  await runUntilIdle();

  const movedEmail = `moved-${crypto.randomBytes(6).toString("hex")}@example.com`;
  await flow.database
    .updateTable("users")
    .set({ email: movedEmail })
    .where("id", "=", userId)
    .execute();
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

  const digest = await flow.database
    .selectFrom("notification_digests as dg")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "dg.occurrence_id",
    )
    .select(["dg.id", "dg.channel", "dg.destination"])
    .where("o.user_id", "=", userId)
    .where("dg.channel", "=", "email")
    .executeTakeFirstOrThrow();
  assert.equal(digest.destination?.toLowerCase(), originalEmail);
  const delivery = await flow.database
    .selectFrom("notification_deliveries")
    .select(["destination"])
    .where("digest_id", "=", digest.id)
    .where("channel", "=", "email")
    .executeTakeFirstOrThrow();
  assert.equal(delivery.destination?.toLowerCase(), originalEmail);
  assert.ok(
    flow.email.sent.some(
      (mail) => mail.to === originalEmail && /digest/iu.test(mail.subject),
    ),
    "the digest went to the stored address, not the new one",
  );
  assert.ok(
    !flow.email.sent.some(
      (mail) => mail.to === movedEmail && /digest/iu.test(mail.subject),
    ),
    "the new address never received the old digest",
  );

  // Crash recovery recreates the missing delivery from the stored digest
  // destination even after another address change.
  await flow.database
    .deleteFrom("notification_deliveries")
    .where("digest_id", "=", digest.id)
    .execute();
  const newerEmail = `newer-${crypto.randomBytes(6).toString("hex")}@example.com`;
  await flow.database
    .updateTable("users")
    .set({ email: newerEmail })
    .where("id", "=", userId)
    .execute();
  await runUntilIdle();
  const recovered = await flow.database
    .selectFrom("notification_deliveries")
    .select(["destination"])
    .where("digest_id", "=", digest.id)
    .where("channel", "=", "email")
    .executeTakeFirstOrThrow();
  assert.equal(recovered.destination?.toLowerCase(), originalEmail);
  assert.ok(
    !flow.email.sent.some((mail) => mail.to === newerEmail),
    "recovery did not redirect the digest to the newer address",
  );
});

await test("mixed stored destinations are not consolidated into one digest", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "mixed");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "02:00",
    endTime: "03:00",
    enabled: true,
  });
  const now = new Date();
  await ensureOpenOccurrenceFixture(userId, {
    start: new Date(now.getTime() - 60 * 60 * 1000),
    end: new Date(now.getTime() + 8 * 60 * 60 * 1000),
  });
  const otherEmail = `other-${crypto.randomBytes(6).toString("hex")}@example.com`;
  const createdAt = new Date(now.getTime() - 60 * 1000);
  const first = await insertPendingEmail(userId, {
    subject: "First original",
    destination: learner.email,
    lane: "bulk",
    createdAt,
  });
  const second = await insertPendingEmail(userId, {
    subject: "Second original",
    destination: otherEmail,
    lane: "bulk",
    createdAt,
  });
  // Do not let finalization reopen the real 02:00–03:00 window and hold the
  // originals again.
  await flow.database
    .updateTable("notification_quiet_hours_schedules")
    .set({ enabled: false })
    .where("user_id", "=", userId)
    .execute();
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date(now.getTime() - 1000) })
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();

  const digests = await flow.database
    .selectFrom("notification_digests as dg")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "dg.occurrence_id",
    )
    .select("dg.id")
    .where("o.user_id", "=", userId)
    .execute();
  assert.equal(digests.length, 0, "mixed destinations make no digest");
  const rows = await flow.database
    .selectFrom("notification_deliveries")
    .select(["id", "status", "destination"])
    .where("id", "in", [first.deliveryId, second.deliveryId])
    .execute();
  assert.ok(rows.every((row) => row.status !== "skipped"));
  assert.equal(
    rows.find((row) => row.id === first.deliveryId)?.destination,
    learner.email,
  );
  assert.equal(
    rows.find((row) => row.id === second.deliveryId)?.destination,
    otherEmail,
  );
  const sent = flow.email.sent;
  assert.ok(
    sent.some(
      (mail) =>
        mail.to === learner.email.toLowerCase() &&
        /First original/u.test(mail.text),
    ),
    "first destination got its own original",
  );
  assert.ok(
    sent.some(
      (mail) => mail.to === otherEmail && /Second original/u.test(mail.text),
    ),
    "second destination got its own original",
  );
});

await test("a disabled preference does not change a bulk digest lane", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "lane");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });
  await flow.database
    .insertInto("notification_preferences")
    .values({
      user_id: userId,
      notification_type: "learning.reminder",
      channel: "email",
      enabled: false,
    })
    .execute();
  const now = new Date();
  await ensureOpenOccurrenceFixture(userId, {
    start: new Date(now.getTime() - 60 * 60 * 1000),
    end: new Date(now.getTime() + 8 * 60 * 60 * 1000),
  });
  const createdAt = new Date(now.getTime() - 60 * 1000);
  const disabled = await insertPendingEmail(userId, {
    type: "learning.reminder",
    subject: "Disabled transactional",
    destination: learner.email,
    lane: "transactional",
    createdAt,
  });
  const enabled = await insertPendingEmail(userId, {
    type: "learning.streak",
    subject: "Enabled bulk",
    destination: learner.email,
    lane: "bulk",
    createdAt,
  });
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date(now.getTime() - 1000) })
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();

  const digest = await flow.database
    .selectFrom("notification_digests as dg")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "dg.occurrence_id",
    )
    .select(["dg.id", "dg.lane", "dg.notification_count"])
    .where("o.user_id", "=", userId)
    .where("dg.channel", "=", "email")
    .executeTakeFirstOrThrow();
  assert.equal(digest.lane, "bulk", "only eligible items decide the lane");
  assert.equal(digest.notification_count, 1);
  const rows = await flow.database
    .selectFrom("notification_deliveries")
    .select(["id", "status", "replaced_by_digest_id"])
    .where("id", "in", [disabled.deliveryId, enabled.deliveryId])
    .execute();
  assert.equal(
    rows.find((row) => row.id === disabled.deliveryId)?.status,
    "skipped",
  );
  assert.equal(
    rows.find((row) => row.id === disabled.deliveryId)?.replaced_by_digest_id,
    null,
    "a preference-skipped original is not linked to the digest",
  );
  assert.equal(
    rows.find((row) => row.id === enabled.deliveryId)?.replaced_by_digest_id,
    digest.id,
  );
});

await test("held scans use UTC cursor tokens under a non-UTC session timezone", async () => {
  const { userId } = await signedUpLearner(flow, "utc");
  const idPrefix = crypto.randomUUID().slice(0, -2);
  const firstId = `${idPrefix}01`;
  const secondId = `${idPrefix}02`;
  await insertPendingEmail(userId, {
    notificationId: firstId,
    destination: "utc@example.com",
    subject: "First",
  });
  await insertPendingEmail(userId, {
    notificationId: secondId,
    destination: "utc@example.com",
    subject: "Second",
  });
  await sql`
    update notifications
    set created_at = '2026-12-18 12:34:56.123456+00'::timestamptz
    where id in (${firstId}, ${secondId})
  `.execute(flow.database);
  const effectiveStart = new Date("2026-12-18T12:00:00Z");
  const effectiveEnd = new Date("2026-12-18T13:00:00Z");
  const now = new Date("2026-12-18T13:00:00Z");
  const { page1, page2 } = await flow.database
    .transaction()
    .execute(async (trx) => {
      await sql`set local time zone 'Asia/Kolkata'`.execute(trx);
      const firstPage = await listHeldEmailNotifications(trx, {
        userId,
        effectiveStart,
        effectiveEnd,
        now,
        limit: 1,
      });
      const secondPage = await listHeldEmailNotifications(trx, {
        userId,
        effectiveStart,
        effectiveEnd,
        now,
        limit: 1,
        after: {
          createdAtToken: firstPage[0]!.created_at_token,
          id: firstPage[0]!.id,
        },
      });
      return { page1: firstPage, page2: secondPage };
    });
  assert.equal(page1[0]?.id, firstId);
  assert.equal(page1[0]?.created_at_token, "2026-12-18T12:34:56.123456Z");
  assert.equal(page2[0]?.id, secondId);
});

await test("skip updates only the exact collected delivery IDs", async () => {
  const { userId } = await signedUpLearner(flow, "skipids");
  const first = await insertPendingEmail(userId, {
    destination: "first@example.com",
    subject: "First",
  });
  const second = await insertPendingEmail(userId, {
    destination: "second@example.com",
    subject: "Second",
  });
  const updated = await skipHeldEmailDeliveries(flow.database, {
    deliveryIds: [first.deliveryId],
    now: new Date(),
    reason: "Suppressed during notification quiet hours",
  });
  assert.equal(updated, 1);
  const rows = await flow.database
    .selectFrom("notification_deliveries")
    .select(["id", "status"])
    .where("id", "in", [first.deliveryId, second.deliveryId])
    .execute();
  assert.equal(
    rows.find((row) => row.id === first.deliveryId)?.status,
    "skipped",
  );
  assert.equal(
    rows.find((row) => row.id === second.deliveryId)?.status,
    "pending",
    "work not collected stays untouched",
  );
});

await test("saving an in-force schedule opens the occurrence and defers held deliveries", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "saveopen");
  const now = new Date();
  const pending = await insertPendingEmail(userId, {
    destination: learner.email,
    subject: "Held before save",
    nextAttemptAt: new Date(now.getTime() + 60_000),
  });
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const localMinutes =
    Number(parts.find((part) => part.type === "hour")?.value ?? 0) * 60 +
    Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const formatMinutes = (value: number) => {
    const wrapped = ((value % 1440) + 1440) % 1440;
    return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
  };
  const saved = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatMinutes(localMinutes - 60),
      endTime: formatMinutes(localMinutes + 60),
      enabled: true,
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data?.active, true);
  assert.ok(saved.body.data?.windowEndsAt);
  const open = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select(["id", "scheduled_end_at"])
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirstOrThrow();
  assert.equal(
    new Date(saved.body.data!.windowEndsAt!).getTime(),
    open.scheduled_end_at.getTime(),
  );
  const deferred = await flow.database
    .selectFrom("notification_deliveries")
    .select("next_attempt_at")
    .where("id", "=", pending.deliveryId)
    .executeTakeFirstOrThrow();
  assert.ok(
    deferred.next_attempt_at.getTime() >=
      open.scheduled_end_at.getTime() - 1000,
    "opening the occurrence defers already queued originals",
  );
  const insertedWhileOpen = await insertPendingEmail(userId, {
    destination: learner.email,
    subject: "Inserted while open",
  });
  const triggered = await flow.database
    .selectFrom("notification_deliveries")
    .select("next_attempt_at")
    .where("id", "=", insertedWhileOpen.deliveryId)
    .executeTakeFirstOrThrow();
  assert.ok(
    triggered.next_attempt_at.getTime() >=
      open.scheduled_end_at.getTime() - 1000,
    "the trigger defers deliveries inserted while the occurrence is open",
  );
});

await test("an expired skip-today row can be replaced", async (t) => {
  const { client, userId } = await signedUpLearner(flow, "expired");
  await client.put("/v1/notification-quiet-hours", {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: true,
  });
  const frozenNow = new Date();
  t.mock.timers.enable({ apis: ["Date"], now: frozenNow.getTime() });
  try {
    const first = await client.post<QuietHoursState>(
      "/v1/notification-quiet-hours/override",
      { kind: "today" },
    );
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const oldRow = await flow.database
      .selectFrom("notification_quiet_hours_overrides")
      .select(["id"])
      .where("user_id", "=", userId)
      .where("kind", "=", "today")
      .where("ended_at", "is", null)
      .executeTakeFirstOrThrow();
    await flow.database
      .updateTable("notification_quiet_hours_overrides")
      .set({
        starts_at: new Date(frozenNow.getTime() - 2 * 60 * 60 * 1000),
        expires_at: new Date(frozenNow.getTime() - 60 * 60 * 1000),
      })
      .where("id", "=", oldRow.id)
      .execute();
    const second = await client.post<QuietHoursState>(
      "/v1/notification-quiet-hours/override",
      { kind: "today" },
    );
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.data?.override?.kind, "today");
    assert.ok(
      new Date(second.body.data!.override!.expiresAt).getTime() >
        frozenNow.getTime(),
    );
    const rows = await flow.database
      .selectFrom("notification_quiet_hours_overrides")
      .select(["id", "ended_at", "expires_at"])
      .where("user_id", "=", userId)
      .where("kind", "=", "today")
      .orderBy("starts_at", "asc")
      .execute();
    const stale = rows.find((row) => row.id === oldRow.id);
    assert.ok(stale?.ended_at, "the expired row was closed before insert");
    assert.equal(stale?.ended_at?.getTime(), stale?.expires_at.getTime());
    const live = rows.filter((row) => row.ended_at === null);
    assert.equal(live.length, 1);
    assert.notEqual(live[0]?.id, oldRow.id);
  } finally {
    t.mock.timers.reset();
  }
});

function kolkataLocalMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  return (
    Number(parts.find((part) => part.type === "hour")?.value ?? 0) * 60 +
    Number(parts.find((part) => part.type === "minute")?.value ?? 0)
  );
}

function formatLocalMinutes(value: number): string {
  const wrapped = ((value % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(
    wrapped % 60,
  ).padStart(2, "0")}`;
}

await test("editing a schedule keeps the occurrence on the API window", async () => {
  const { client, userId } = await signedUpLearner(flow, "editbounds");
  const now = new Date();
  const local = kolkataLocalMinutes(now);
  const first = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatLocalMinutes(local - 120),
      endTime: formatLocalMinutes(local + 120),
      enabled: true,
    },
  );
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const before = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select("id")
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirstOrThrow();
  const edited = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatLocalMinutes(local - 30),
      endTime: formatLocalMinutes(local + 90),
      enabled: true,
    },
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const after = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select(["id", "scheduled_end_at"])
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirstOrThrow();
  assert.equal(after.id, before.id, "same occurrence is kept for the edit");
  assert.equal(
    after.scheduled_end_at.getTime(),
    new Date(edited.body.data!.windowEndsAt!).getTime(),
    "stored occurrence matches the API window",
  );
});

await test("moving the start earlier also holds a chat push that was already waiting", async () => {
  const { client, userId } = await signedUpLearner(flow, "editearlier");
  const now = new Date();
  const local = kolkataLocalMinutes(now);
  const save = async (startedMinutesAgo: number) =>
    ok(
      await client.put("/v1/notification-quiet-hours", {
        timezone: "Asia/Kolkata",
        startTime: formatLocalMinutes(local - startedMinutesAgo),
        endTime: formatLocalMinutes(local + 120),
        enabled: true,
      }),
    );
  await save(30);
  // Sent before quiet hours began and still waiting for a retry.
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("push_deliveries")
    .values({
      id,
      user_id: userId,
      source: "chat",
      dedupe_key: `chat:${crypto.randomUUID()}:${userId}`,
      payload: JSON.stringify({ kind: "chat_message", data: {} }),
      created_at: new Date(now.getTime() - 60 * 60 * 1000),
      next_attempt_at: new Date(now.getTime() + 60 * 1000),
      expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      updated_at: now,
    })
    .execute();
  const heldSince = async () =>
    (
      await flow.database
        .selectFrom("push_deliveries")
        .select("quiet_hours_prior_next_attempt_at")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).quiet_hours_prior_next_attempt_at;
  assert.equal(await heldSince(), null);
  await save(90);
  assert.ok(await heldSince(), "held, so it is checked again before it rings");
  await flow.database
    .deleteFrom("push_deliveries")
    .where("id", "=", id)
    .execute();
});

await test("closing an overdue occurrence opens the window in force now", async () => {
  const { client, userId } = await signedUpLearner(flow, "overdue");
  const now = new Date();
  const local = kolkataLocalMinutes(now);
  const saved = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatLocalMinutes(local - 60),
      endTime: formatLocalMinutes(local + 120),
      enabled: true,
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.ok(saved.body.data?.windowEndsAt);
  const initial = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select("id")
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirstOrThrow();
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({
      scheduled_start_at: new Date(now.getTime() - 25 * 60 * 60 * 1000),
      scheduled_end_at: new Date(now.getTime() - 24 * 60 * 60 * 1000),
    })
    .where("id", "=", initial.id)
    .execute();
  await runUntilIdle();
  const open = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select(["id", "scheduled_end_at"])
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  assert.equal(open.length, 1, "the current window is open again");
  assert.notEqual(open[0]!.id, initial.id);
  assert.equal(
    open[0]!.scheduled_end_at.getTime(),
    new Date(saved.body.data!.windowEndsAt!).getTime(),
    "the reopened occurrence uses the current window",
  );
});

await test("releasing a quiet-hours hold restores each sender deadline", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "deadline");
  const now = new Date();
  const future = new Date(now.getTime() + 10 * 60 * 1000);
  const other = `other-${crypto.randomBytes(6).toString("hex")}@example.com`;
  const futureRow = await insertPendingEmail(userId, {
    destination: learner.email,
    subject: "Future retry",
    lane: "transactional",
    nextAttemptAt: future,
  });
  const pastRow = await insertPendingEmail(userId, {
    destination: other,
    subject: "Past due",
    lane: "transactional",
  });
  const local = kolkataLocalMinutes(now);
  const saved = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatLocalMinutes(local - 60),
      endTime: formatLocalMinutes(local + 60),
      enabled: true,
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.ok(saved.body.data?.windowEndsAt);
  const held = await flow.database
    .selectFrom("notification_deliveries")
    .select(["id", "next_attempt_at", "quiet_hours_prior_next_attempt_at"])
    .where("id", "in", [futureRow.deliveryId, pastRow.deliveryId])
    .execute();
  const heldFuture = held.find((row) => row.id === futureRow.deliveryId)!;
  assert.ok(
    heldFuture.next_attempt_at.getTime() >=
      new Date(saved.body.data!.windowEndsAt!).getTime() - 1000,
    "opening defers the row",
  );
  assert.equal(
    heldFuture.quiet_hours_prior_next_attempt_at?.getTime(),
    future.getTime(),
    "the sender deadline is recorded separately",
  );
  const off = await client.delete<QuietHoursState>(
    "/v1/notification-quiet-hours",
  );
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const released = await flow.database
    .selectFrom("notification_deliveries")
    .select([
      "id",
      "status",
      "next_attempt_at",
      "quiet_hours_prior_next_attempt_at",
    ])
    .where("id", "in", [futureRow.deliveryId, pastRow.deliveryId])
    .execute();
  const releasedFuture = released.find(
    (row) => row.id === futureRow.deliveryId,
  )!;
  assert.equal(
    releasedFuture.next_attempt_at.getTime(),
    future.getTime(),
    "release restores the original future deadline",
  );
  assert.equal(releasedFuture.quiet_hours_prior_next_attempt_at, null);
  await runUntilIdle();
  const afterRun = await flow.database
    .selectFrom("notification_deliveries")
    .select(["id", "status", "next_attempt_at"])
    .where("id", "in", [futureRow.deliveryId, pastRow.deliveryId])
    .execute();
  assert.equal(
    afterRun.find((row) => row.id === pastRow.deliveryId)?.status,
    "sent",
    "a due original is delivered at once",
  );
  const futureAfter = afterRun.find((row) => row.id === futureRow.deliveryId)!;
  assert.equal(futureAfter.status, "pending");
  assert.equal(
    futureAfter.next_attempt_at.getTime(),
    future.getTime(),
    "a later retry keeps waiting",
  );
});

await test("partially delivered pushes keep their device scope instead of digesting", async () => {
  const { client, userId } = await signedUpLearner(flow, "partialpush");
  const phoneFid = `ppush${crypto.randomBytes(8).toString("hex")}`;
  await client.put("/v1/me/push-devices", {
    fid: phoneFid,
    applicationId: FLOW_PHONE_APP_ID,
    platform: "android",
    pushAllowed: true,
  });
  const now = new Date();
  const local = kolkataLocalMinutes(now);
  const saved = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatLocalMinutes(local - 60),
      endTime: formatLocalMinutes(local + 60),
      enabled: true,
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await queueEmail(userId);
  await runUntilIdle();
  const device = await flow.database
    .selectFrom("push_devices")
    .select("id")
    .where("fid", "=", phoneFid)
    .executeTakeFirstOrThrow();
  const pushRow = await flow.database
    .selectFrom("push_deliveries as p")
    .innerJoin("notifications as n", "n.id", "p.notification_id")
    .select("p.id")
    .where("n.recipient_user_id", "=", userId)
    .where("p.source", "=", "notification")
    .executeTakeFirstOrThrow();
  await flow.database
    .updateTable("push_deliveries")
    .set({
      pending_device_ids: [device.id],
      next_attempt_at: new Date(now.getTime() - 60_000),
      quiet_hours_prior_next_attempt_at: new Date(now.getTime() - 60_000),
    })
    .where("id", "=", pushRow.id)
    .execute();
  await flow.database
    .updateTable("notifications")
    .set({ created_at: new Date(now.getTime() - 60 * 1000) })
    .where("recipient_user_id", "=", userId)
    .execute();
  // Turn the schedule off in the database so finalizing this window does
  // not reopen a new in-force window that would hold the push again.
  await flow.database
    .updateTable("notification_quiet_hours_schedules")
    .set({ enabled: false })
    .where("user_id", "=", userId)
    .execute();
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: new Date(now.getTime() - 1000) })
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .execute();
  await runUntilIdle();
  const pushDigest = await flow.database
    .selectFrom("notification_digests as dg")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "dg.occurrence_id",
    )
    .select("dg.id")
    .where("o.user_id", "=", userId)
    .where("dg.channel", "=", "push")
    .executeTakeFirst();
  assert.equal(pushDigest, undefined, "a partial push is not digested");
  const pushAfter = await flow.database
    .selectFrom("push_deliveries")
    .select("status")
    .where("id", "=", pushRow.id)
    .executeTakeFirstOrThrow();
  assert.equal(
    pushAfter.status,
    "sent",
    "the remaining device retry is delivered",
  );
  assert.ok(
    fakeFcm.pushesFor(phoneFid).length >= 1,
    "the phone received the original push",
  );
});

await test("quiet-hours bounds include the start and exclude the end", async () => {
  const { userId, learner } = await signedUpLearner(flow, "bounds");
  const now = new Date();
  const start = new Date(now.getTime() - 60 * 60 * 1000);
  const end = new Date(now.getTime() + 60 * 60 * 1000);
  await ensureOpenOccurrenceFixture(userId, { start, end });
  const occurrence = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select("id")
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirstOrThrow();

  const cases = [
    {
      key: "before",
      createdAt: new Date(start.getTime() - 60_000),
      afterClaim: "sent",
      afterFinalize: "sent",
    },
    {
      key: "atStart",
      createdAt: start,
      afterClaim: "pending",
      afterFinalize: "skipped",
    },
    {
      key: "inside",
      createdAt: new Date(now.getTime() - 30 * 60 * 1000),
      afterClaim: "pending",
      afterFinalize: "skipped",
    },
    {
      key: "atEnd",
      createdAt: now,
      afterClaim: "pending",
      afterFinalize: "sent",
    },
    {
      key: "afterEnd",
      createdAt: end,
      afterClaim: "sent",
      afterFinalize: "sent",
    },
  ] as const;
  const deliveryIds = new Map<string, string>();
  for (const entry of cases) {
    const inserted = await insertPendingEmail(userId, {
      subject: `Bounds ${entry.key}`,
      destination: learner.email,
      createdAt: entry.createdAt,
    });
    deliveryIds.set(entry.key, inserted.deliveryId);
  }

  await runUntilIdle();
  const readStatuses = async () => {
    const result = new Map<string, string>();
    for (const entry of cases) {
      const row = await flow.database
        .selectFrom("notification_deliveries")
        .select("status")
        .where("id", "=", deliveryIds.get(entry.key)!)
        .executeTakeFirstOrThrow();
      result.set(entry.key, row.status);
    }
    return result;
  };
  const afterClaim = await readStatuses();
  for (const entry of cases) {
    assert.equal(
      afterClaim.get(entry.key),
      entry.afterClaim,
      `${entry.key} after claim`,
    );
  }

  // Shorten the window to end now: the notification created at exactly that
  // end must stay out of the digest, while the one at the start is included.
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ scheduled_end_at: now })
    .where("id", "=", occurrence.id)
    .execute();
  await runUntilIdle();
  const afterFinalize = await readStatuses();
  for (const entry of cases) {
    assert.equal(
      afterFinalize.get(entry.key),
      entry.afterFinalize,
      `${entry.key} after finalization`,
    );
  }
  const digest = await flow.database
    .selectFrom("notification_digests")
    .select("notification_count")
    .where("occurrence_id", "=", occurrence.id)
    .where("channel", "=", "email")
    .executeTakeFirstOrThrow();
  assert.equal(digest.notification_count, 2);
});

await test("incomplete window opening holds enabled schedules fail-closed", async () => {
  const held = await signedUpLearner(flow, "holdclosed");
  const disabled = await signedUpLearner(flow, "holdopen");
  const now = new Date();
  const claimNow = new Date(now.getTime() + 1000);
  const leaseUntil = new Date(claimNow.getTime() + 60_000);

  try {
    const insertEmailOriginal = async (
      userId: string,
      subject: string,
      createdAt: Date,
    ) => {
      const notificationId = crypto.randomUUID();
      const deliveryId = crypto.randomUUID();
      await flow.database
        .insertInto("notifications")
        .values({
          id: notificationId,
          source_event_id: crypto.randomUUID(),
          recipient_user_id: userId,
          type: "learning.reminder",
          category: "learning",
          title: subject,
          body: "Body",
          deep_link: null,
          created_at: createdAt,
        })
        .execute();
      await flow.database
        .insertInto("notification_deliveries")
        .values({
          id: deliveryId,
          notification_id: notificationId,
          digest_id: null,
          channel: "email",
          status: "pending",
          lane: "bulk",
          destination: "learner@example.com",
          payload: {
            subject,
            text: "Body",
            html: "<p>Body</p>",
          } as Json,
          locked_until: null,
          provider_message_id: null,
          last_error: null,
          sent_at: null,
        })
        .execute();
      return { notificationId, deliveryId };
    };
    const insertPush = async (
      userId: string,
      source: "notification" | "chat" | "digest",
      notificationId: string | null,
      dedupeKey: string,
    ) => {
      const id = crypto.randomUUID();
      await flow.database
        .insertInto("push_deliveries")
        .values({
          id,
          user_id: userId,
          source,
          notification_id: notificationId,
          dedupe_key: dedupeKey,
          payload: { title: "Push" } as Json,
          pending_device_ids: null,
          locked_until: null,
          last_error: null,
          sent_at: null,
          expires_at: new Date(claimNow.getTime() + 60 * 60 * 1000),
        })
        .execute();
      return id;
    };

    await flow.database
      .insertInto("notification_quiet_hours_schedules")
      .values({
        user_id: held.userId,
        timezone: "Asia/Kolkata",
        start_time: "22:00",
        end_time: "06:30",
        enabled: true,
      })
      .execute();
    await flow.database
      .insertInto("notification_quiet_hours_schedules")
      .values({
        user_id: disabled.userId,
        timezone: "Asia/Kolkata",
        start_time: "22:00",
        end_time: "06:30",
        enabled: false,
      })
      .execute();
    await flow.database
      .insertInto("notification_quiet_hours_overrides")
      .values({
        id: crypto.randomUUID(),
        user_id: held.userId,
        kind: "duration",
        local_date: null,
        starts_at: new Date(now.getTime() - 30 * 60 * 1000),
        expires_at: new Date(now.getTime() + 30 * 60 * 1000),
        ended_at: null,
      })
      .execute();

    const heldOriginal = await insertEmailOriginal(
      held.userId,
      "Held original",
      new Date(now.getTime() - 2 * 60 * 60 * 1000),
    );
    const overriddenOriginal = await insertEmailOriginal(
      held.userId,
      "Overridden original",
      new Date(now.getTime() - 10 * 60 * 1000),
    );
    const disabledOriginal = await insertEmailOriginal(
      disabled.userId,
      "Disabled original",
      new Date(now.getTime() - 2 * 60 * 60 * 1000),
    );
    const heldPush = await insertPush(
      held.userId,
      "notification",
      heldOriginal.notificationId,
      `notification:${heldOriginal.notificationId}`,
    );
    const chatPush = await insertPush(
      held.userId,
      "chat",
      null,
      `chat:${crypto.randomUUID()}`,
    );
    const digestPush = await insertPush(
      held.userId,
      "digest",
      null,
      `notification-digest:${crypto.randomUUID()}`,
    );
    const disabledPush = await insertPush(
      disabled.userId,
      "notification",
      disabledOriginal.notificationId,
      `notification:${disabledOriginal.notificationId}`,
    );

    const occurrenceId = crypto.randomUUID();
    await flow.database
      .insertInto("notification_quiet_hours_occurrences")
      .values({
        id: occurrenceId,
        user_id: held.userId,
        local_date: "2026-12-20",
        scheduled_start_at: new Date(now.getTime() - 5 * 60 * 60 * 1000),
        scheduled_end_at: new Date(now.getTime() - 4 * 60 * 60 * 1000),
        status: "digested",
        ended_at: new Date(now.getTime() - 4 * 60 * 60 * 1000),
      })
      .execute();
    const digestId = crypto.randomUUID();
    await flow.database
      .insertInto("notification_digests")
      .values({
        id: digestId,
        occurrence_id: occurrenceId,
        channel: "email",
        notification_count: 1,
        lane: "bulk",
        destination: "learner@example.com",
        payload: { subject: "Digest" } as Json,
      })
      .execute();
    const digestEmailId = crypto.randomUUID();
    await flow.database
      .insertInto("notification_deliveries")
      .values({
        id: digestEmailId,
        notification_id: null,
        digest_id: digestId,
        channel: "email",
        status: "pending",
        lane: "bulk",
        destination: "learner@example.com",
        payload: {
          subject: "Digest",
          text: "Digest",
          html: "<p>Digest</p>",
        } as Json,
        locked_until: null,
        provider_message_id: null,
        last_error: null,
        sent_at: null,
      })
      .execute();

    const claimedEmails = await claimEmailDeliveries(flow.database, {
      limit: 1000,
      bulkLimit: 1000,
      now: claimNow,
      leaseUntil,
      maxAttempts: 3,
      holdEnabledSchedules: true,
    });
    const claimedEmailIds = new Set(claimedEmails.map((row) => row.id));
    assert.equal(
      claimedEmailIds.has(heldOriginal.deliveryId),
      false,
      "enabled schedule original held fail-closed",
    );
    assert.equal(
      claimedEmailIds.has(overriddenOriginal.deliveryId),
      true,
      "override-covered original is claimable",
    );
    assert.equal(
      claimedEmailIds.has(disabledOriginal.deliveryId),
      true,
      "disabled schedule original is claimable",
    );
    assert.equal(
      claimedEmailIds.has(digestEmailId),
      true,
      "digest email is claimable",
    );

    const claimedPushes = await claimPushDeliveries(flow.database, {
      limit: 1000,
      now: claimNow,
      leaseUntil,
      maxAttempts: 3,
      holdEnabledSchedules: true,
    });
    const claimedPushIds = new Set(claimedPushes.map((row) => row.id));
    assert.equal(
      claimedPushIds.has(heldPush),
      false,
      "enabled schedule push original held fail-closed",
    );
    assert.equal(claimedPushIds.has(chatPush), true, "chat push is claimable");
    assert.equal(
      claimedPushIds.has(digestPush),
      true,
      "digest push is claimable",
    );
    assert.equal(
      claimedPushIds.has(disabledPush),
      true,
      "disabled schedule push is claimable",
    );
  } finally {
    await sql`delete from push_deliveries where user_id in (${held.userId}, ${disabled.userId})`.execute(
      flow.database,
    );
    await sql`delete from notification_deliveries where notification_id in (select id from notifications where recipient_user_id in (${held.userId}, ${disabled.userId})) or digest_id in (select d.id from notification_digests d join notification_quiet_hours_occurrences o on o.id = d.occurrence_id where o.user_id in (${held.userId}, ${disabled.userId}))`.execute(
      flow.database,
    );
    await sql`delete from notification_digests where occurrence_id in (select id from notification_quiet_hours_occurrences where user_id in (${held.userId}, ${disabled.userId}))`.execute(
      flow.database,
    );
    await sql`delete from notification_quiet_hours_occurrences where user_id in (${held.userId}, ${disabled.userId})`.execute(
      flow.database,
    );
    await sql`delete from notifications where recipient_user_id in (${held.userId}, ${disabled.userId})`.execute(
      flow.database,
    );
    await sql`delete from notification_quiet_hours_overrides where user_id in (${held.userId}, ${disabled.userId})`.execute(
      flow.database,
    );
    await sql`delete from notification_quiet_hours_schedules where user_id in (${held.userId}, ${disabled.userId})`.execute(
      flow.database,
    );
  }
});

await test("saving an in-force schedule finalizes an overdue occurrence first", async () => {
  const { client, userId, learner } = await signedUpLearner(flow, "overdueput");
  const now = new Date();
  const local = kolkataLocalMinutes(now);
  const first = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatLocalMinutes(local - 120),
      endTime: formatLocalMinutes(local + 120),
      enabled: true,
    },
  );
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const previous = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select("id")
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirstOrThrow();
  const oldStart = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  const oldEnd = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  await flow.database
    .updateTable("notification_quiet_hours_occurrences")
    .set({
      scheduled_start_at: oldStart,
      scheduled_end_at: oldEnd,
    })
    .where("id", "=", previous.id)
    .execute();
  const pending = await insertPendingEmail(userId, {
    subject: "Previous day original",
    destination: learner.email,
    createdAt: new Date(now.getTime() - 2.5 * 60 * 60 * 1000),
  });

  const saved = await client.put<QuietHoursState>(
    "/v1/notification-quiet-hours",
    {
      timezone: "Asia/Kolkata",
      startTime: formatLocalMinutes(local - 30),
      endTime: formatLocalMinutes(local + 90),
      enabled: true,
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const oldOccurrence = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select(["id", "status", "scheduled_end_at"])
    .where("id", "=", previous.id)
    .executeTakeFirstOrThrow();
  assert.equal(oldOccurrence.status, "digested");
  assert.equal(
    oldOccurrence.scheduled_end_at.getTime(),
    oldEnd.getTime(),
    "the old window keeps its own cutoff",
  );
  const current = await flow.database
    .selectFrom("notification_quiet_hours_occurrences")
    .select(["id", "scheduled_end_at"])
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .executeTakeFirstOrThrow();
  assert.notEqual(current.id, previous.id);
  assert.ok(current.scheduled_end_at.getTime() > now.getTime());
  const original = await flow.database
    .selectFrom("notification_deliveries")
    .select(["status", "replaced_by_digest_id"])
    .where("id", "=", pending.deliveryId)
    .executeTakeFirstOrThrow();
  assert.equal(original.status, "skipped");
  const digest = await flow.database
    .selectFrom("notification_digests")
    .select(["id", "notification_count"])
    .where("occurrence_id", "=", previous.id)
    .where("channel", "=", "email")
    .executeTakeFirstOrThrow();
  assert.equal(digest.notification_count, 1);
  assert.equal(original.replaced_by_digest_id, digest.id);
});

await test("today override coverage ends at the next local midnight", async () => {
  const coverage = await todayOverrideCoverage(flow.database, {
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    now: new Date("2026-12-20T10:00:00Z"),
  });
  assert.equal(coverage.localDate, "2026-12-20");
  assert.equal(coverage.nextMidnight.toISOString(), "2026-12-20T18:30:00.000Z");
  assert.equal(coverage.windowEnd?.toISOString(), "2026-12-21T01:00:00.000Z");
});

await test("DST fall-back uses the window's absolute end", async () => {
  const window = await currentWindowForSchedule(flow.database, {
    timezone: "America/New_York",
    startTime: "01:00",
    endTime: "02:00",
    now: new Date("2026-11-01T06:30:00Z"),
  });
  assert.ok(window, "the repeated hour is inside the window");
  assert.equal(
    window!.scheduled_end_at.toISOString(),
    "2026-11-01T07:00:00.000Z",
  );
});

await flow.close();
