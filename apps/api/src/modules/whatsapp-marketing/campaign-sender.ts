/**
 * Sends campaigns. Every message costs money, so a person is marked
 * "sending" before the call and is never sent the same campaign twice: a
 * send whose outcome is unknown stays failed. Campaigns stay inside Meta's
 * daily limit less the reserve for sign-in codes, and wait when it is used
 * up. Several API servers run this; an advisory lock lets one work at a time.
 */
import { sql } from "kysely";
import { ZodError } from "zod";
import type { WhatsAppSendResult } from "@veolms/services";

import { config } from "../../config.ts";
import { AppError } from "../../lib/errors.ts";
import {
  insertOutgoingMessage,
  setMarketingConsent,
} from "../whatsapp/index.ts";
import {
  campaignMessage,
  campaignProblem,
  type CampaignTemplate,
} from "./campaign-message.ts";
import { createLinkToken } from "./campaign-links.ts";
import * as repository from "./campaigns.repository.ts";
import type { CampaignRow, RecipientRow } from "./campaigns.repository.ts";
import { loadCampaignTemplate } from "./campaigns.service.ts";
import { isUsNumber } from "./us-numbers.ts";
import {
  TEMPLATE_GONE,
  type WhatsAppMarketingContext,
} from "./whatsapp-marketing.context.ts";
import {
  whatsAppAudienceSchema,
  whatsAppCampaignVariablesSchema,
} from "@veolms/contracts";

const LOCK = "veolms:whatsapp-campaigns";
/** Longer than a send can take. */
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
  no_number: "No verified number",
  not_agreed: "Has not agreed to offers",
  stopped: "Stopped offers",
  us_number: "US number: Meta does not deliver offers there",
};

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

  /** Puts a person back to be sent later, without using up an attempt. */
  const putBack = (row: RecipientRow, attempts: number, dueAt = new Date()) =>
    repository.updateRecipient(database, row.id, {
      status: "pending",
      attempt_count: attempts,
      due_at: dueAt,
      locked_until: null,
    });

  const finish = (
    row: RecipientRow,
    status: "failed" | "skipped",
    code: string,
    message: string,
  ) =>
    repository.updateRecipient(database, row.id, {
      status,
      error_code: code,
      last_error: message.slice(0, 500),
      locked_until: null,
    });

  async function record(
    row: RecipientRow,
    template: CampaignTemplate,
    result: WhatsAppSendResult,
  ) {
    await insertOutgoingMessage(database, {
      waMessageId: result.status === "sent" ? result.messageId : null,
      phoneNo: row.phone_no,
      userId: row.user_id,
      kind: template.category === "utility" ? "utility" : "marketing",
      purpose: "campaign",
      templateName: template.name,
      status: result.status === "failed" ? "failed" : "accepted",
      ...(result.status === "failed"
        ? {
            errorCode: result.code,
            errorMetaCode: result.metaCode,
            errorMessage: result.message.slice(0, 500),
          }
        : {}),
    });
  }

  /**
   * Sends to one claimed person. "sent" used one of the quota; "stop" ends
   * this pass.
   */
  async function sendOne(
    row: RecipientRow,
  ): Promise<"sent" | "skipped" | "stop"> {
    const campaign = await repository.findCampaign(database, row.campaign_id);
    if (!campaign) {
      await finish(row, "skipped", "CANCELLED", "The campaign was removed");
      return "skipped";
    }
    /** Nothing was sent: the person keeps their attempt. */
    const hold = async (reason: string) => {
      await putBack(row, row.attempt_count - 1);
      await pause(campaign, reason);
      return "skipped" as const;
    };
    const loaded = await load(campaign);
    if (!loaded) return await hold(TEMPLATE_GONE);
    const { template, headerFile, variables } = loaded;
    if (template.status === "pending") {
      // Its review began since this person was claimed: they wait for it.
      await putBack(row, row.attempt_count - 1);
      return "skipped";
    }
    const problem = campaignProblem(template, variables, headerFile);
    if (problem) return await hold(problem);

    // Checked again as it is sent: the list may be days old.
    const person = row.user_id
      ? await repository.findPerson(database, row.user_id)
      : undefined;
    const skip = async (reason: keyof typeof SKIPPED) => {
      await finish(row, "skipped", reason.toUpperCase(), SKIPPED[reason]);
      return "skipped" as const;
    };
    if (
      !person ||
      person.is_deleted ||
      person.phone_no !== row.phone_no ||
      !person.phone_verified_at
    ) {
      return await skip("no_number");
    }
    const optedIn = person.marketing_opted_in_at;
    const optedOut = person.marketing_opted_out_at;
    if (optedOut && (!optedIn || optedOut >= optedIn)) {
      return await skip("stopped");
    }
    if (!optedIn) return await skip("not_agreed");
    if (isUsNumber(row.phone_no)) return await skip("us_number");

    const values = {
      name: person.display_name ?? "",
      academyName: await repository.findAcademyName(database),
    };
    let message;
    try {
      message = campaignMessage(
        { ...template, draft: template.draft! },
        variables,
        headerFile,
        values,
        (place) => createLinkToken({ kind: "recipient", id: row.id, place }),
      );
    } catch (error) {
      logger.warn(
        { err: error, campaignId: campaign.id },
        "WhatsApp message could not be built",
      );
      return await hold("This campaign's message can't be built.");
    }
    const result = await context.services.whatsapp.sendTemplate(
      row.phone_no,
      message,
    );
    if (result.status === "sent") {
      await repository.updateRecipient(database, row.id, {
        status: "sent",
        wa_message_id: result.messageId,
        sent_at: new Date(),
        locked_until: null,
        error_code: null,
        last_error: null,
      });
      await record(row, template, result);
      return "sent";
    }
    if (result.status === "logged") {
      await putBack(row, row.attempt_count - 1);
      return "stop";
    }
    // No answer from Meta: it may have gone out. The lease stays on the row,
    // so it still counts against today's limit.
    if (result.code === "UNAVAILABLE" && result.metaCode === undefined) {
      await repository.updateRecipient(database, row.id, {
        status: "failed",
        error_code: "UNKNOWN_OUTCOME",
        last_error: "We can't tell if this went out",
      });
      return "stop";
    }
    await record(row, template, result);
    const pauseReason = PAUSE_REASONS[result.code];
    if (pauseReason) {
      await putBack(row, row.attempt_count - 1);
      await pause(campaign, pauseReason);
      return "skipped";
    }
    if (result.metaCode === MARKETING_OPTED_OUT) {
      await setMarketingConsent(database, {
        phoneNo: row.phone_no,
        agreed: false,
        at: new Date(),
      });
      return await skip("stopped");
    }
    if (result.code === "RATE_LIMITED") {
      if (row.attempt_count >= MAX_ATTEMPTS) {
        await finish(row, "failed", result.code, "Meta's rate limit");
      } else {
        await putBack(
          row,
          row.attempt_count,
          new Date(Date.now() + RETRY_MS * row.attempt_count),
        );
      }
      // Anything but a limit on this one number slows the whole pass.
      return result.metaCode === PAIR_RATE_LIMIT ? "skipped" : "stop";
    }
    await finish(row, "failed", result.code, result.message);
    return "skipped";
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
      const row = await repository.claimRecipient(
        database,
        new Date(),
        new Date(Date.now() + LEASE_MS),
      );
      if (!row) break;
      const outcome = await sendOne(row);
      if (outcome === "sent") sent += 1;
      if (outcome === "stop") break;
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
