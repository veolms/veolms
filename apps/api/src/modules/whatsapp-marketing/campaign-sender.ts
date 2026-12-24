/**
 * Sends campaigns. Every message costs money, so people are marked "sending"
 * before the call and are never sent the same campaign twice: a send whose
 * outcome is unknown stays failed until Meta reports on it. People are taken
 * and their results saved in groups, so a campaign of thousands costs the
 * database hundreds of statements. Campaigns stay inside Meta's daily limit
 * less the reserve for sign-in codes, and wait when it is used up. Several
 * API servers run this; an advisory lock lets one work at a time.
 */
import { sql } from "kysely";
import { ZodError } from "zod";

import { config } from "../../config.ts";
import { mapWithConcurrency } from "../../lib/concurrency.ts";
import { AppError } from "../../lib/errors.ts";
import { reachNow } from "../marketing/marketing-channel.ts";
import {
  insertOutgoingMessages,
  setMarketingConsents,
  type OutgoingMessageRecord,
} from "../whatsapp/index.ts";
import {
  campaignMessage,
  campaignProblem,
  messageRecord,
  templateWords,
} from "./campaign-message.ts";
import { createLinkToken } from "./campaign-links.ts";
import * as repository from "./campaigns.repository.ts";
import type {
  CampaignRow,
  RecipientOutcome,
  RecipientRow,
} from "./campaigns.repository.ts";
import { loadCampaignTemplate } from "./campaigns.service.ts";
import { WHATSAPP } from "./whatsapp-audience.ts";
import {
  TEMPLATE_GONE,
  type WhatsAppMarketingContext,
} from "./whatsapp-marketing.context.ts";
import {
  whatsAppAudienceSchema,
  whatsAppCampaignVariablesSchema,
} from "@veolms/contracts";

const LOCK = "veolms:whatsapp-campaigns";
const GROUP_SIZE = 25;
/** Calls to Meta under way at the same time. */
const AT_ONCE = 5;
const SAVE_TRIES = 5;
/** Longer than sending to a group can take. */
const LEASE_MS = 5 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
/** Meta: too many messages to this one number. */
const PAIR_RATE_LIMIT = 131056;
const MARKETING_OPTED_OUT = 131050;

const PAUSE_REASONS: Partial<Record<string, string>> = {
  PAYMENT_ISSUE:
    "Meta could not charge for messages. Check the payment method in Meta.",
  AUTH_FAILED: "Meta refused our access token.",
  TEMPLATE_UNAVAILABLE: "Meta is not accepting this template.",
};

const SKIPPED = {
  removed: "Taken off the list",
  no_verified_number: "No verified number",
  not_agreed: "Has not agreed to offers",
  stopped: "Stopped offers",
  us_number: "US number: Meta does not deliver offers there",
};

interface Result {
  outcome: RecipientOutcome;
  log?: OutgoingMessageRecord;
  /** Meta says this number wants no offers. */
  stopped?: string;
  /** Ends this pass. */
  stop?: boolean;
}

/** To be sent later, without using up an attempt. */
const putBack = (row: RecipientRow): RecipientOutcome => ({
  id: row.id,
  status: "pending",
  attempts: row.attempt_count - 1,
});

export function createWhatsAppCampaignSender(
  context: WhatsAppMarketingContext,
) {
  const { database, logger } = context;

  async function pause(campaign: CampaignRow, reason: string) {
    await repository.changeCampaign(
      database,
      campaign.id,
      ["scheduled", "sending"],
      { status: "paused", pause_reason: reason },
    );
    logger.warn(
      { campaignId: campaign.id, reason },
      "WhatsApp campaign paused",
    );
  }

  /**
   * A campaign's template and settings, or null when they can't be read: that
   * campaign is then paused and the others carry on. Anything else, such as
   * the database being unreachable, ends the pass.
   */
  async function load(campaign: CampaignRow) {
    try {
      const variables = whatsAppCampaignVariablesSchema.parse(
        campaign.variables,
      );
      const audience = whatsAppAudienceSchema.parse(campaign.audience);
      const loaded = await loadCampaignTemplate(
        context,
        campaign.template_id,
        variables,
      );
      return { ...loaded, variables, audience };
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof ZodError)) {
        throw error;
      }
      logger.warn(
        { err: error, campaignId: campaign.id },
        "WhatsApp campaign could not be loaded",
      );
      return null;
    }
  }

  /** Lists the people of a campaign whose time has come. */
  async function startDue(now: Date) {
    for (const campaign of await repository.listDueCampaigns(database, now)) {
      const loaded = await load(campaign);
      if (!loaded) {
        await pause(campaign, TEMPLATE_GONE);
        continue;
      }
      const { template, headerFile, variables, audience } = loaded;
      const problem = campaignProblem(template, variables, headerFile, now);
      if (problem) {
        await pause(campaign, problem);
        continue;
      }
      await database.transaction().execute(async (transaction) => {
        const started = await repository.changeCampaign(
          transaction,
          campaign.id,
          ["scheduled"],
          { status: "sending", started_at: now },
        );
        if (!started) return;
        await repository.insertRecipients(transaction, campaign.id, audience);
      });
    }
  }

  /** What a group's people need: their campaigns, themselves, the academy. */
  async function loadGroup(rows: readonly RecipientRow[]) {
    const campaigns = new Map<
      string,
      { campaign: CampaignRow; loaded: Awaited<ReturnType<typeof load>> }
    >();
    for (const id of new Set(rows.map((row) => row.campaign_id))) {
      const campaign = await repository.findCampaign(database, id);
      if (campaign) {
        campaigns.set(id, { campaign, loaded: await load(campaign) });
      }
    }
    // Checked again as they are sent to: the list may be days old.
    // Someone from a list is written to on the number the list has.
    const people = await reachNow(
      database,
      WHATSAPP,
      rows.map((row) => ({
        ...row,
        user_id: row.person_id ? null : row.user_id,
        address: row.phone_no,
      })),
    );
    return {
      campaigns,
      people,
      academyName: await repository.findAcademyName(database),
      /** Campaigns to pause, with the reason. */
      paused: new Map<string, string>(),
    };
  }
  type Group = Awaited<ReturnType<typeof loadGroup>>;

  const blocked = (
    row: RecipientRow,
    { people }: Group,
  ): keyof typeof SKIPPED | null => {
    const person = people.get(row.id);
    if (!person || person.removed) return "removed";
    // Changed since the campaign began.
    if (person.contact !== row.phone_no) return "no_verified_number";
    return person.left_out as keyof typeof SKIPPED | null;
  };

  /**
   * Sends to one claimed person. Writes nothing: what became of it is saved
   * with the rest of the group.
   */
  async function sendOne(row: RecipientRow, group: Group): Promise<Result> {
    const finish = (
      status: "failed" | "skipped",
      errorCode: string,
      error: string,
    ): RecipientOutcome => ({
      id: row.id,
      status,
      attempts: row.attempt_count,
      errorCode,
      error,
    });
    const skip = (reason: keyof typeof SKIPPED) =>
      finish("skipped", reason.toUpperCase(), SKIPPED[reason]);

    const found = group.campaigns.get(row.campaign_id);
    if (!found) {
      return {
        outcome: finish("skipped", "CANCELLED", "The campaign was removed"),
      };
    }
    const { campaign, loaded } = found;
    if (group.paused.has(campaign.id)) return { outcome: putBack(row) };
    /** Nothing was sent: the person keeps their attempt. */
    const hold = (reason: string): Result => {
      group.paused.set(campaign.id, reason);
      return { outcome: putBack(row) };
    };
    if (!loaded) return hold(TEMPLATE_GONE);
    const { template, headerFile, variables } = loaded;
    // Its review began since this person was claimed: they wait for it.
    if (template.status === "pending") return { outcome: putBack(row) };
    const problem = campaignProblem(template, variables, headerFile);
    if (problem) return hold(problem);
    const reason = blocked(row, group);
    if (reason) return { outcome: skip(reason) };

    const person = {
      name: group.people.get(row.id)?.name ?? "",
      academyName: group.academyName,
    };
    let message;
    try {
      message = campaignMessage(
        { ...template, draft: template.draft! },
        variables,
        headerFile,
        person,
        (place) => createLinkToken({ kind: "recipient", id: row.id, place }),
      );
    } catch (error) {
      logger.warn(
        { err: error, campaignId: campaign.id },
        "WhatsApp message could not be built",
      );
      return hold("This campaign's message can't be built.");
    }
    const result = await context.services.whatsapp.sendTemplate(
      row.phone_no,
      message,
      { reference: row.id },
    );
    // Console mode: nothing left the machine.
    if (result.status === "logged") {
      return { outcome: putBack(row), stop: true };
    }
    const log = messageRecord(
      template,
      row,
      "campaign",
      result,
      templateWords(template.draft!, variables, person),
    );
    if (result.status === "sent") {
      return {
        outcome: {
          id: row.id,
          status: "sent",
          attempts: row.attempt_count,
          waMessageId: result.messageId,
        },
        log,
      };
    }
    // No answer from Meta: it may have gone out, and Meta's report on it
    // settles that.
    if (result.code === "UNAVAILABLE" && result.metaCode === undefined) {
      return {
        outcome: {
          ...finish(
            "failed",
            "UNKNOWN_OUTCOME",
            "We can't tell if this went out",
          ),
          unclear: true,
        },
        stop: true,
      };
    }
    const pauseReason = PAUSE_REASONS[result.code];
    if (pauseReason) return { ...hold(pauseReason), log };
    if (result.metaCode === MARKETING_OPTED_OUT) {
      return { outcome: skip("stopped"), log, stopped: row.phone_no };
    }
    if (result.code === "RATE_LIMITED") {
      return {
        outcome:
          row.attempt_count >= MAX_ATTEMPTS
            ? finish("failed", result.code, "Meta's rate limit")
            : {
                id: row.id,
                status: "pending",
                attempts: row.attempt_count,
                dueAt: new Date(Date.now() + RETRY_MS * row.attempt_count),
              },
        log,
        // Anything but a limit on this one number slows the whole pass.
        stop: result.metaCode !== PAIR_RATE_LIMIT,
      };
    }
    return { outcome: finish("failed", result.code, result.message), log };
  }

  /** The messages are out: a busy database is asked again, Meta is not. */
  async function save(results: readonly Result[], group: Group) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await database.transaction().execute(async (transaction) => {
          const now = await repository.saveOutcomes(
            transaction,
            results.map((result) => result.outcome),
          );
          await insertOutgoingMessages(
            transaction,
            results.flatMap(({ outcome, log }) => {
              const status = now.get(outcome.id);
              // Meta's report may have come first.
              const ahead =
                outcome.status === "sent" &&
                (status === "delivered" ||
                  status === "read" ||
                  status === "failed");
              return log ? [{ ...log, ...(ahead ? { status } : {}) }] : [];
            }),
          );
          await setMarketingConsents(
            transaction,
            results.flatMap(({ stopped }) =>
              stopped
                ? [{ phoneNo: stopped, agreed: false, at: new Date() }]
                : [],
            ),
          );
        });
        break;
      } catch (error) {
        if (attempt >= SAVE_TRIES) throw error;
        logger.warn(
          { err: error, people: results.length, attempt },
          "WhatsApp campaign results not saved yet",
        );
        await new Promise((done) => setTimeout(done, 1_000 * attempt));
      }
    }
    for (const [id, reason] of group.paused) {
      await pause(group.campaigns.get(id)!.campaign, reason);
    }
  }

  async function sendGroup(rows: RecipientRow[]) {
    const group = await loadGroup(rows);
    let stop = false;
    const results = await mapWithConcurrency(rows, AT_ONCE, async (row) => {
      if (stop) return { outcome: putBack(row) };
      const result = await sendOne(row, group);
      if (result.stop) stop = true;
      return result;
    });
    await save(results, group);
    return {
      sent: results.filter((result) => result.outcome.status === "sent").length,
      stop,
    };
  }

  async function pass(now: Date): Promise<number> {
    const unclear = await repository.failUnclearSends(database, now);
    if (unclear) logger.warn({ unclear }, "WhatsApp sends left unclear");
    await startDue(now);
    const { left } = await context.quota();
    const budget = Math.min(
      left ?? Number.POSITIVE_INFINITY,
      config.WHATSAPP_MARKETING_PER_CYCLE,
    );
    let sent = 0;
    while (sent < budget) {
      const rows = await repository.claimRecipients(
        database,
        new Date(),
        new Date(Date.now() + LEASE_MS),
        Math.min(GROUP_SIZE, budget - sent),
      );
      if (!rows.length) break;
      const group = await sendGroup(rows);
      sent += group.sent;
      if (group.stop) break;
    }
    await repository.finishCampaigns(database);
    return sent;
  }

  /**
   * One pass, unless offers are off, WhatsApp is not set up or another
   * server is at it. Returns how many were sent.
   */
  async function runOnce(now = new Date()): Promise<number> {
    if (
      !config.WHATSAPP_MARKETING_ENABLED ||
      !context.meta.configured ||
      context.services.whatsapp.mode !== "cloud"
    ) {
      return 0;
    }
    // The lock belongs to a connection, so it is held on one of its own.
    return await database.connection().execute(async (connection) => {
      const lock = await sql<{ locked: boolean }>`
        select pg_try_advisory_lock(hashtext(${LOCK})) as locked
      `.execute(connection);
      if (!lock.rows[0]?.locked) return 0;
      try {
        return await pass(now);
      } finally {
        await sql`select pg_advisory_unlock(hashtext(${LOCK}))`.execute(
          connection,
        );
      }
    });
  }

  return { runOnce };
}
