import {
  readMarketingDesign,
  DEFAULT_MARKETING_AUDIENCE,
  MARKETING_AUTOMATION_KEYS,
  MARKETING_AUTOMATIONS,
  MARKETING_RECIPIENTS_PAGE_SIZE,
  marketingAudienceSchema,
  marketingAutomationKeySchema,
  marketingAutomationSettingsSchema,
  marketingBlocksSchema,
  marketingEmailProblems,
  type MarketingAnalyticsQuery,
  type MarketingAudience,
  type MarketingAutomation,
  type MarketingAutomationKey,
  type MarketingAutomationSettings,
  type MarketingAudiencePreviewRequest,
  type MarketingAudiencePreviewResponse,
  type MarketingEmail,
  type MarketingEmailListQuery,
  type MarketingEmailListResponse,
  type MarketingEmailSummary,
  type MarketingLeadsQuery,
  type MarketingPreviewRequest,
  type MarketingRecipientsQuery,
  type CreateMarketingEmailRequest,
  type UpdateMarketingEmailRequest,
} from "@veolms/contracts";
import type { Database, MarketingEmailStatus } from "@veolms/database";
import type { EmailService } from "@veolms/services/email";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { assertUsageAllowed } from "../../lib/usage-limits.ts";
import {
  checkoutReminderPlan,
  withCheckoutReminderDefaults,
} from "./checkout-reminder-schedule.ts";
import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";
import { resolveSupportedTimeZone } from "../../lib/time-zone.ts";
import { findTemplate } from "./email-templates.repository.ts";
import { marketingAnalytics } from "./marketing-analytics.ts";
import { marketingSources } from "./marketing-sources.ts";
import { EMAIL, previewAudience } from "./marketing-audience.ts";
import { listLeads } from "./marketing-leads.ts";
import { renderMarketingEmail, siteUrl } from "./marketing-render.ts";
import {
  automationTemplate,
  broadcastTemplate,
} from "./marketing-templates.ts";
import * as repository from "./marketing.repository.ts";

/** The longest a broadcast may be scheduled ahead. */
const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;
/** Test emails per staff member per hour: enough to iterate, not to spam. */
const TESTS_PER_HOUR = 20;

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function notFound(): AppError {
  return new AppError(
    404,
    "MARKETING_EMAIL_NOT_FOUND",
    "This email was not found.",
  );
}

function defaultSettings(
  key: MarketingAutomationKey,
): MarketingAutomationSettings {
  const settings = { wait: MARKETING_AUTOMATIONS[key].default, courseId: null };
  return key === "checkout_reminder"
    ? withCheckoutReminderDefaults(settings)
    : settings;
}

function readSettings(
  key: MarketingAutomationKey,
  value: unknown,
): MarketingAutomationSettings {
  const parsed = marketingAutomationSettingsSchema.safeParse(value);
  if (!parsed.success) return defaultSettings(key);
  // Finish your checkout as the sender reads it: settings saved before it
  // had a second step, quiet hours or a discount get those defaults.
  return key === "checkout_reminder"
    ? withCheckoutReminderDefaults(parsed.data)
    : parsed.data;
}

function toSummary(
  row: repository.MarketingEmailRow,
  stats = repository.EMPTY_STATS,
): MarketingEmailSummary {
  const key = marketingAutomationKeySchema.safeParse(row.automation_key);
  return {
    id: row.id,
    kind: row.kind,
    automationKey: key.success ? key.data : null,
    step: row.step,
    name: row.name,
    description: row.description,
    subject: row.subject,
    status: row.status,
    scheduledAt: iso(row.scheduled_at),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    pauseReason: row.pause_reason,
    stats,
  };
}

function toEmail(
  row: repository.MarketingEmailRow,
  stats = repository.EMPTY_STATS,
): MarketingEmail {
  const blocks = marketingBlocksSchema.safeParse(row.blocks);
  const audience = marketingAudienceSchema.safeParse(row.audience);
  const key = marketingAutomationKeySchema.safeParse(row.automation_key);
  return {
    ...toSummary(row, stats),
    preheader: row.preheader,
    blocks: blocks.success ? blocks.data : [],
    design: readMarketingDesign(row.design),
    audience:
      row.kind === "broadcast"
        ? audience.success
          ? audience.data
          : DEFAULT_MARKETING_AUDIENCE
        : null,
    settings: key.success ? readSettings(key.data, row.settings) : null,
    enabledAt: iso(row.enabled_at),
    resendOf: row.resend_of,
  };
}

function checkSettings(
  key: MarketingAutomationKey,
  settings: MarketingAutomationSettings,
): MarketingAutomationSettings {
  const meta = MARKETING_AUTOMATIONS[key];
  if (settings.wait < meta.min || settings.wait > meta.max) {
    throw new AppError(
      400,
      "MARKETING_WAIT_OUT_OF_RANGE",
      `Choose between ${meta.min} and ${meta.max} ${meta.unit}.`,
    );
  }
  if (key !== "checkout_reminder") {
    // The follow-up, quiet hours and coupon belong to Finish your checkout.
    return {
      wait: settings.wait,
      courseId: meta.perCourse ? settings.courseId : null,
    };
  }
  // Judge the plan the sender will follow, defaults included.
  const plan = checkoutReminderPlan(settings);
  if (plan.step2Hours !== null && plan.step2Hours < plan.step1Hours + 2) {
    throw new AppError(
      400,
      "MARKETING_SECOND_STEP_TOO_SOON",
      "Send the second email at least 2 hours after the first.",
    );
  }
  return {
    wait: settings.wait,
    courseId: settings.courseId,
    ...(settings.secondStep !== undefined
      ? { secondStep: settings.secondStep }
      : {}),
    ...(settings.quietHours !== undefined
      ? { quietHours: settings.quietHours }
      : {}),
    ...(settings.coupon !== undefined ? { coupon: settings.coupon } : {}),
  };
}

export function createMarketingService({
  database,
  email,
}: {
  database: Kysely<Database>;
  email: EmailService;
}) {
  const testsSent = new Map<string, number[]>();

  async function withStats(
    row: repository.MarketingEmailRow,
  ): Promise<MarketingEmail> {
    const stats = await repository.statsFor(database, [row.id]);
    return toEmail(row, stats.get(row.id));
  }

  async function findViewer(userId: string | null) {
    const person = userId
      ? (await repository.findPeople(database, [userId])).get(userId)
      : undefined;
    return {
      displayName: person?.display_name ?? null,
      email: person?.email ?? null,
    };
  }

  async function requireEmail(
    id: string,
  ): Promise<repository.MarketingEmailRow> {
    const row = await repository.findEmail(database, id);
    if (!row) throw notFound();
    return row;
  }

  async function requireBroadcast(
    id: string,
  ): Promise<repository.MarketingEmailRow> {
    const row = await requireEmail(id);
    if (row.kind !== "broadcast") throw notFound();
    return row;
  }

  function assertReady(row: repository.MarketingEmailRow) {
    const blocks = marketingBlocksSchema.safeParse(row.blocks);
    const problems = marketingEmailProblems({
      subject: row.subject,
      blocks: blocks.success ? blocks.data : [],
    });
    if (problems.length) {
      throw new AppError(400, "MARKETING_EMAIL_NOT_READY", problems.join(" "));
    }
  }

  /** The email of one step, made from its template the first time. */
  async function ensureStepEmail(
    key: MarketingAutomationKey,
    userId: string | null,
    step: 1 | 2,
  ): Promise<repository.MarketingEmailRow> {
    const existing = await repository.findAutomationEmail(database, key, step);
    if (existing) return existing;
    const start = automationTemplate(key, siteUrl(), step);
    // A second step made after the first was switched on (an academy that
    // ran the automation before it had two steps) starts in the same state,
    // counting from the same time: the switch is already on and the step 2
    // editor has none of its own.
    const first =
      step === 2
        ? await repository.findAutomationEmail(database, key, 1)
        : null;
    const live = first?.status === "active";
    return await repository.insertAutomationEmailOnce(database, {
      kind: "automation",
      automationKey: key,
      step,
      ...start,
      audience: null,
      // The follow-up is configured on the first email.
      settings: step === 1 ? defaultSettings(key) : null,
      status: live ? "active" : "paused",
      enabledAt: live ? first.enabled_at : null,
      createdBy: userId,
    });
  }

  /** The automation's email, made from its template the first time. */
  async function openAutomation(
    key: MarketingAutomationKey,
    userId: string | null,
    step: 1 | 2 = 1,
  ) {
    if (step === 2 && key !== "checkout_reminder") {
      throw new AppError(
        400,
        "MARKETING_STEP_NOT_SUPPORTED",
        "This automation has only one email.",
      );
    }
    const first = await ensureStepEmail(key, userId, 1);
    // Also covers academies that opened it before it had a second step.
    const second =
      key === "checkout_reminder"
        ? await ensureStepEmail(key, userId, 2)
        : null;
    return await withStats(step === 2 && second ? second : first);
  }

  return {
    async listBroadcasts(
      query: MarketingEmailListQuery,
    ): Promise<MarketingEmailListResponse> {
      const rows = await repository.listBroadcasts(
        database,
        query,
        decodeCursor(query.cursor),
      );
      const page = rows.slice(0, query.limit);
      const stats = await repository.statsFor(
        database,
        page.map((row) => row.id),
      );
      const last = page.at(-1);
      return {
        emails: page.map((row) => toSummary(row, stats.get(row.id))),
        nextCursor:
          rows.length > query.limit && last
            ? encodeCursor(last.created_at, last.id)
            : null,
      };
    },

    async create(
      {
        name,
        description,
        template,
        templateId,
        audience,
      }: CreateMarketingEmailRequest,
      userId: string | null,
    ) {
      const own = templateId ? await findTemplate(database, templateId) : null;
      if (templateId && !own) {
        throw new AppError(404, "NOT_FOUND", "This template was not found.");
      }
      const start = own
        ? {
            name: own.name,
            subject: own.subject,
            preheader: own.preheader,
            blocks: own.blocks,
            design: own.design,
          }
        : broadcastTemplate(template, siteUrl());
      const row = await repository.insertEmail(database, {
        kind: "broadcast",
        automationKey: null,
        ...start,
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        audience: audience ?? DEFAULT_MARKETING_AUDIENCE,
        settings: null,
        status: "draft",
        createdBy: userId,
      });
      return toEmail(row);
    },

    async get(id: string) {
      return await withStats(await requireEmail(id));
    },

    async update(id: string, patch: UpdateMarketingEmailRequest) {
      const current = await requireEmail(id);
      const key = marketingAutomationKeySchema.safeParse(
        current.automation_key,
      );
      if (patch.settings !== undefined && current.step !== 1) {
        throw new AppError(
          400,
          "MARKETING_STEP_SETTINGS",
          "The timing is set on the first email.",
        );
      }
      // A broadcast can change until it starts sending; an automation's
      // email any time (it applies to the emails not yet sent).
      const statuses: MarketingEmailStatus[] =
        current.kind === "broadcast"
          ? ["draft", "scheduled"]
          : ["active", "paused"];
      const saved = await repository.updateEmail(
        database,
        id,
        {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.description !== undefined
            ? { description: patch.description }
            : {}),
          ...(patch.subject !== undefined ? { subject: patch.subject } : {}),
          ...(patch.preheader !== undefined
            ? { preheader: patch.preheader }
            : {}),
          ...(patch.blocks !== undefined ? { blocks: patch.blocks } : {}),
          ...(patch.design !== undefined ? { design: patch.design } : {}),
          ...(patch.audience !== undefined && current.kind === "broadcast"
            ? { audience: patch.audience }
            : {}),
          ...(patch.settings !== undefined && key.success
            ? { settings: checkSettings(key.data, patch.settings) }
            : {}),
        },
        statuses,
      );
      if (!saved) {
        throw new AppError(
          409,
          "MARKETING_EMAIL_LOCKED",
          "This email is already being sent, so it can't be changed.",
        );
      }
      // A scheduled broadcast whose subject or content was emptied goes back to draft.
      if (saved.status === "scheduled") {
        const blocks = marketingBlocksSchema.safeParse(saved.blocks);
        if (
          marketingEmailProblems({
            subject: saved.subject,
            blocks: blocks.success ? blocks.data : [],
          }).length
        ) {
          const draft = await repository.setStatus(
            database,
            id,
            ["scheduled"],
            "draft",
            {
              scheduled_at: null,
            },
          );
          return await withStats(draft ?? saved);
        }
      }
      return await withStats(saved);
    },

    async duplicate(id: string, userId: string | null) {
      const source = await requireBroadcast(id);
      const audience = marketingAudienceSchema.safeParse(source.audience);
      const row = await repository.insertEmail(database, {
        kind: "broadcast",
        automationKey: null,
        name: `${source.name} (copy)`.slice(0, 120),
        description: source.description,
        subject: source.subject,
        preheader: source.preheader,
        blocks: source.blocks,
        design: source.design,
        // A copy of a resend goes to the whole audience again.
        audience:
          audience.success && audience.data.segment.type !== "not_opened"
            ? audience.data
            : DEFAULT_MARKETING_AUDIENCE,
        settings: null,
        status: "draft",
        createdBy: userId,
      });
      return toEmail(row);
    },

    async remove(id: string) {
      const row = await requireBroadcast(id);
      if (row.status === "sending") {
        throw new AppError(
          409,
          "MARKETING_EMAIL_SENDING",
          "Stop sending this email before deleting it.",
        );
      }
      await repository.softDeleteEmail(database, id);
    },

    async schedule(id: string, sendAt: string | null) {
      const row = await requireBroadcast(id);
      if (row.status !== "draft" && row.status !== "scheduled") {
        throw new AppError(
          409,
          "MARKETING_EMAIL_LOCKED",
          "This email has already been sent.",
        );
      }
      assertReady(row);
      const audience = marketingAudienceSchema.safeParse(row.audience);
      if (!audience.success) {
        throw new AppError(
          400,
          "MARKETING_AUDIENCE_MISSING",
          "Choose who gets this email.",
        );
      }
      const recipients = await repository.countAudience(
        database,
        audience.data,
      );
      if (recipients === 0) {
        throw new AppError(
          400,
          "MARKETING_AUDIENCE_EMPTY",
          "Nobody in this audience can get the email yet. Choose another audience.",
        );
      }
      await assertUsageAllowed("marketing_emails", recipients);
      const now = Date.now();
      const when = sendAt ? new Date(sendAt) : new Date(now);
      if (sendAt && when.getTime() < now - 60_000) {
        throw new AppError(
          400,
          "MARKETING_SCHEDULE_PAST",
          "Choose a time in the future.",
        );
      }
      if (when.getTime() > now + MAX_SCHEDULE_AHEAD_MS) {
        throw new AppError(
          400,
          "MARKETING_SCHEDULE_TOO_FAR",
          "Choose a time within a year.",
        );
      }
      // Now: queued at once, so the page shows it sending straight away.
      const saved = sendAt
        ? await repository.setStatus(
            database,
            id,
            ["draft", "scheduled"],
            "scheduled",
            {
              scheduled_at: when,
            },
          )
        : await database
            .transaction()
            .execute((trx) =>
              repository.startBroadcast(trx, id, audience.data, when),
            );
      if (!saved)
        throw new AppError(
          409,
          "MARKETING_EMAIL_LOCKED",
          "This email has already been sent.",
        );
      return await withStats(saved);
    },

    /** A scheduled email goes back to draft; one that is sending stops. */
    async cancel(id: string) {
      const row = await requireBroadcast(id);
      const saved =
        row.status === "scheduled"
          ? await repository.setStatus(database, id, ["scheduled"], "draft", {
              scheduled_at: null,
            })
          : await repository.setStatus(
              database,
              id,
              ["sending", "paused"],
              "cancelled",
            );
      if (!saved) {
        throw new AppError(
          409,
          "MARKETING_EMAIL_NOT_CANCELLABLE",
          "This email can't be stopped now.",
        );
      }
      return await withStats(saved);
    },

    async pause(id: string) {
      await requireBroadcast(id);
      const saved = await repository.setStatus(
        database,
        id,
        ["sending"],
        "paused",
      );
      if (!saved) {
        throw new AppError(
          409,
          "MARKETING_EMAIL_NOT_SENDING",
          "Only an email that is sending can be paused.",
        );
      }
      return await withStats(saved);
    },

    async resume(id: string) {
      await requireBroadcast(id);
      const saved = await repository.setStatus(
        database,
        id,
        ["paused"],
        "sending",
        { pause_reason: null },
      );
      if (!saved) {
        throw new AppError(
          409,
          "MARKETING_EMAIL_NOT_PAUSED",
          "This email is not paused.",
        );
      }
      return await withStats(saved);
    },

    /** A new draft of a sent email, for those who did not open it. */
    async resend(id: string, subject: string, userId: string | null) {
      const source = await requireBroadcast(id);
      if (source.status !== "sent" && source.status !== "cancelled") {
        throw new AppError(
          409,
          "MARKETING_EMAIL_NOT_SENT",
          "You can resend once the email has finished sending.",
        );
      }
      const audience: MarketingAudience = {
        segment: { type: "not_opened", emailId: source.id },
        excludeCourseIds: [],
      };
      const row = await repository.insertEmail(database, {
        kind: "broadcast",
        automationKey: null,
        name: `${source.name} (resend)`.slice(0, 120),
        subject,
        preheader: source.preheader,
        blocks: source.blocks,
        design: source.design,
        audience,
        settings: null,
        status: "draft",
        resendOf: source.id,
        createdBy: userId,
      });
      return toEmail(row);
    },

    async preview(input: MarketingPreviewRequest, viewerId: string | null) {
      const viewer = await findViewer(viewerId);
      const content = await renderMarketingEmail(database, {
        subject: input.subject,
        preheader: input.preheader,
        blocks: input.blocks,
        design: input.design,
        person: viewer,
        course:
          input.automationKey &&
          MARKETING_AUTOMATIONS[input.automationKey].aboutCourse
            ? { title: "your course", slug: "your-course" }
            : null,
      });
      return { subject: content.subject, html: content.html };
    },

    async sendTest(id: string, viewerId: string) {
      const row = await requireEmail(id);
      const viewer = { id: viewerId, ...(await findViewer(viewerId)) };
      if (!viewer.email) {
        throw new AppError(
          400,
          "MARKETING_TEST_NO_EMAIL",
          "Your account has no email address.",
        );
      }
      const hourAgo = Date.now() - 60 * 60 * 1000;
      const recent = (testsSent.get(viewer.id) ?? []).filter(
        (at) => at > hourAgo,
      );
      if (recent.length >= TESTS_PER_HOUR) {
        throw new AppError(
          429,
          "MARKETING_TEST_LIMIT",
          "That's a lot of tests. Try again in a little while.",
        );
      }
      const key = marketingAutomationKeySchema.safeParse(row.automation_key);
      const content = await renderMarketingEmail(database, {
        subject: `[Test] ${row.subject || row.name}`,
        preheader: row.preheader,
        blocks: row.blocks,
        design: readMarketingDesign(row.design),
        person: { displayName: viewer.displayName },
        course:
          key.success && MARKETING_AUTOMATIONS[key.data].aboutCourse
            ? { title: "your course", slug: "your-course" }
            : null,
      });
      const result = await email.send(viewer.email, content);
      if (result.status === "failed") {
        throw new AppError(
          502,
          "MARKETING_TEST_FAILED",
          "The test email could not be sent. Try again.",
        );
      }
      testsSent.set(viewer.id, [...recent, Date.now()]);
      return { sentTo: viewer.email };
    },

    async countAudience(audience: MarketingAudience) {
      return { count: await repository.countAudience(database, audience) };
    },

    async previewAudience(
      input: MarketingAudiencePreviewRequest,
    ): Promise<MarketingAudiencePreviewResponse> {
      return await previewAudience(database, EMAIL, input);
    },

    async overview(days: number) {
      return await repository.overview(database, days);
    },

    async analytics(query: MarketingAnalyticsQuery) {
      return await marketingAnalytics(database, {
        ...query,
        timeZone:
          (await resolveSupportedTimeZone(database, query.timeZone)) ?? "UTC",
      });
    },

    async sources(days: number) {
      return await marketingSources(database, days);
    },

    async leads(query: MarketingLeadsQuery) {
      return await listLeads(database, EMAIL, query);
    },

    async audienceOptions() {
      return await repository.listAudienceOptions(database);
    },

    async report(id: string) {
      const row = await requireEmail(id);
      const recovery = row.automation_key === "checkout_reminder";
      const [stats, revenue, skipReasons, coupons] = await Promise.all([
        repository.statsFor(database, [row.id]),
        recovery
          ? repository.checkoutRecoveryFor(database, row.id).then((found) => ({
              ...found,
              currency: found.currency ?? "INR",
            }))
          : repository.revenueFor(database, row.id),
        repository.skipReasonsFor(database, row.id),
        recovery ? repository.reminderCouponsFor(database, row.id) : null,
      ]);
      return {
        stats: stats.get(row.id) ?? repository.EMPTY_STATS,
        tracksDelivery: repository.tracksDelivery(),
        revenue,
        skipReasons,
        coupons,
      };
    },

    async recipients(id: string, query: MarketingRecipientsQuery) {
      await requireEmail(id);
      const { rows, total } = await repository.listRecipients(
        database,
        id,
        query.filter,
        query.search,
        query.page,
        MARKETING_RECIPIENTS_PAGE_SIZE,
      );
      return {
        recipients: rows.map((row) => ({
          id: row.id,
          userId: row.user_id,
          name: row.name,
          email: row.email,
          status: row.status,
          sentAt: iso(row.sent_at),
          deliveredAt: iso(row.delivered_at),
          bouncedAt: iso(row.bounced_at),
          complainedAt: iso(row.complained_at),
          openedAt: iso(row.opened_at ?? row.clicked_at),
          clickedAt: iso(row.clicked_at),
          unsubscribedAt: iso(row.unsubscribed_at),
          error: row.status === "sent" ? null : row.last_error,
        })),
        total,
        page: query.page,
        pageSize: MARKETING_RECIPIENTS_PAGE_SIZE,
      };
    },

    async listAutomations(): Promise<MarketingAutomation[]> {
      const rows = await repository.listAutomationEmails(database);
      const stats = await repository.statsFor(
        database,
        rows.map((row) => row.id),
      );
      return MARKETING_AUTOMATION_KEYS.map((key) => {
        const ofKey = rows
          .filter((candidate) => candidate.automation_key === key)
          .sort((a, b) => a.step - b.step);
        // Later steps show only here, never as automations of their own.
        const row = ofKey.find((candidate) => candidate.step === 1);
        return {
          key,
          email: row ? toSummary(row, stats.get(row.id)) : null,
          steps: ofKey.map((step) => toSummary(step, stats.get(step.id))),
          settings: row
            ? readSettings(key, row.settings)
            : defaultSettings(key),
        };
      });
    },

    openAutomation,

    async setAutomationActive(
      key: MarketingAutomationKey,
      active: boolean,
      userId: string | null,
    ) {
      // Opening makes every step's email, so they switch together.
      const opened = await openAutomation(key, userId);
      const email = await repository.findEmail(database, opened.id);
      if (!email) throw notFound();
      const second =
        key === "checkout_reminder"
          ? await repository.findAutomationEmail(database, key, 2)
          : null;
      if (active) {
        assertReady(email);
        const plan =
          key === "checkout_reminder"
            ? checkoutReminderPlan(readSettings(key, email.settings))
            : null;
        const secondOn = second !== null && plan?.step2Hours !== null;
        if (second && secondOn) assertReady(second);
        // One time for every step, so they start counting together.
        const enabledAt = new Date();
        const saved =
          email.status === "active"
            ? email
            : await repository.setStatus(
                database,
                email.id,
                ["paused"],
                "active",
                { enabled_at: enabledAt },
              );
        if (second && second.status !== "active") {
          await repository.setStatus(
            database,
            second.id,
            ["paused"],
            "active",
            { enabled_at: saved?.enabled_at ?? enabledAt },
          );
        }
        return await withStats(saved ?? email);
      }
      const saved = await repository.setStatus(
        database,
        email.id,
        ["active"],
        "paused",
      );
      if (second) {
        await repository.setStatus(database, second.id, ["active"], "paused");
      }
      return await withStats(saved ?? email);
    },
  };
}

export type MarketingService = ReturnType<typeof createMarketingService>;
