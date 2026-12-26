/**
 * Campaigns: one approved template to one audience, now or later. The
 * sending itself is campaign-sender.ts.
 */
import {
  whatsAppAudienceSchema,
  whatsAppCampaignVariablesSchema,
  type CreateWhatsAppCampaignRequest,
  type MarketingAudiencePreviewResponse,
  type MarketingLeadsQuery,
  type MarketingLeadsResponse,
  type MarketingOverview,
  type SendWhatsAppTemplateRequest,
  type SendWhatsAppTestRequest,
  type UpdateWhatsAppCampaignRequest,
  type WhatsAppAudience,
  type WhatsAppAudienceCountResponse,
  type WhatsAppAudiencePreviewRequest,
  type WhatsAppCampaign,
  type WhatsAppCampaignCounts,
  type WhatsAppCampaignListQuery,
  type WhatsAppCampaignListResponse,
  type WhatsAppCampaignReportResponse,
  type WhatsAppCampaignVariables,
  type WhatsAppMarketingStatusResponse,
  type WhatsAppRecipientListQuery,
  type WhatsAppRecipientListResponse,
} from "@veolms/contracts";
import type { WhatsAppCampaignRowStatus } from "@veolms/database";
import type { WhatsAppTemplate } from "@veolms/services";

import { config } from "../../config.ts";
import { AppError } from "../../lib/errors.ts";
import { isCursorUuid } from "../../lib/keyset.ts";
import {
  countAudience as countPeople,
  previewAudience as previewPeople,
} from "../marketing/marketing-audience.ts";
import { listLeads } from "../marketing/marketing-leads.ts";
import { insertOutgoingMessages } from "../whatsapp/index.ts";
import {
  campaignMessage,
  campaignProblem,
  messageRecord,
  templateWords,
  testVariables,
  type CampaignTemplate,
  type HeaderFile,
} from "./campaign-message.ts";
import { createLinkToken } from "./campaign-links.ts";
import * as repository from "./campaigns.repository.ts";
import type { CampaignRow } from "./campaigns.repository.ts";
import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";
import { fromMetaQuality } from "./meta-status.ts";
import * as templatesRepository from "./templates.repository.ts";
import { readDraft } from "./templates.service.ts";
import { isUsNumber } from "./us-numbers.ts";
import { hasStoppedOffers, WHATSAPP } from "./whatsapp-audience.ts";
import {
  isLockedName,
  type WhatsAppMarketingContext,
} from "./whatsapp-marketing.context.ts";

const NO_COUNTS: WhatsAppCampaignCounts = {
  total: 0,
  pending: 0,
  sent: 0,
  delivered: 0,
  read: 0,
  clicked: 0,
  replied: 0,
  failed: 0,
  skipped: 0,
  stopped: 0,
};

const readVariables = (value: unknown): WhatsAppCampaignVariables =>
  whatsAppCampaignVariablesSchema.parse(value);

export function assertSendingEnabled(): void {
  if (!config.WHATSAPP_MARKETING_ENABLED) {
    throw new AppError(
      409,
      "WHATSAPP_MARKETING_OFF",
      "Sending WhatsApp offers is switched off on this server.",
    );
  }
}

/** A campaign's template and chosen header file, as they are now. */
export async function loadCampaignTemplate(
  context: WhatsAppMarketingContext,
  templateId: string,
  variables: WhatsAppCampaignVariables,
): Promise<{ template: CampaignTemplate; headerFile: HeaderFile | null }> {
  const row = await templatesRepository.findTemplate(
    context.database,
    templateId,
  );
  if (!row || isLockedName(row.name)) {
    throw new AppError(404, "NOT_FOUND", "That template was not found.");
  }
  const [upload] = variables.headerMediaId
    ? await templatesRepository.findMedia(context.database, [
        variables.headerMediaId,
      ])
    : [];
  return {
    template: {
      name: row.name,
      language: row.language,
      status: row.status,
      category: row.category,
      draft: readDraft(row.draft),
    },
    headerFile: upload?.url
      ? { kind: upload.kind, url: upload.url, fileName: upload.file_name }
      : null,
  };
}

export function createCampaignsService(context: WhatsAppMarketingContext) {
  const { database } = context;

  async function required(id: string): Promise<CampaignRow> {
    const row = await repository.findCampaign(database, id);
    if (!row) {
      throw new AppError(404, "NOT_FOUND", "That campaign was not found.");
    }
    return row;
  }

  function present(
    row: CampaignRow,
    counts: Map<string, WhatsAppCampaignCounts>,
  ): WhatsAppCampaign {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      templateId: row.template_id,
      templateName: row.template_name,
      templateLanguage: row.template_language,
      status: row.status,
      pauseReason: row.pause_reason,
      variables: readVariables(row.variables),
      audience: whatsAppAudienceSchema.parse(row.audience),
      scheduledAt: row.scheduled_at?.toISOString() ?? null,
      startedAt: row.started_at?.toISOString() ?? null,
      finishedAt: row.finished_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      counts: counts.get(row.id) ?? NO_COUNTS,
    };
  }

  async function get(id: string): Promise<WhatsAppCampaign> {
    const row = await required(id);
    return present(row, await repository.countRecipients(database, [id]));
  }

  async function list(
    query: WhatsAppCampaignListQuery,
  ): Promise<WhatsAppCampaignListResponse> {
    const rows = await repository.listCampaigns(
      database,
      query,
      decodeCursor(query.cursor),
    );
    const page = rows.slice(0, query.limit);
    const counts = await repository.countRecipients(
      database,
      page.map((row) => row.id),
    );
    const last = page.at(-1);
    return {
      campaigns: page.map((row) => present(row, counts)),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor(last.created_at, last.id)
          : null,
    };
  }

  async function assertUsableTemplate(templateId: string) {
    const { template } = await loadCampaignTemplate(context, templateId, {
      values: {},
    });
    if (template.category === "authentication" || !template.draft) {
      throw new AppError(
        409,
        "WHATSAPP_CAMPAIGN_NOT_READY",
        "This template can't be used for a campaign.",
      );
    }
  }

  async function create(input: CreateWhatsAppCampaignRequest, userId: string) {
    await assertUsableTemplate(input.templateId);
    const id = await repository.insertCampaign(database, {
      name: input.name,
      description: input.description ?? "",
      template_id: input.templateId,
      variables: JSON.stringify(input.variables),
      audience: JSON.stringify(input.audience),
      pause_reason: null,
      scheduled_at: null,
      started_at: null,
      finished_at: null,
      deleted_at: null,
      created_by: userId,
    });
    return await get(id);
  }

  /** The change, or a 409 naming what the campaign is now. */
  async function change(
    id: string,
    from: readonly WhatsAppCampaignRowStatus[],
    values: Parameters<typeof repository.changeCampaign>[3],
    executor: Parameters<typeof repository.changeCampaign>[0] = database,
  ) {
    if (!(await repository.changeCampaign(executor, id, from, values))) {
      const { status } = await required(id);
      throw new AppError(
        409,
        "WHATSAPP_CAMPAIGN_STATE",
        `This can't be done while the campaign is ${status}.`,
      );
    }
  }

  async function update(id: string, input: UpdateWhatsAppCampaignRequest) {
    await required(id);
    if (input.templateId) await assertUsableTemplate(input.templateId);
    await change(id, ["draft"], {
      ...(input.name ? { name: input.name } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.templateId ? { template_id: input.templateId } : {}),
      ...(input.variables
        ? { variables: JSON.stringify(input.variables) }
        : {}),
      ...(input.audience ? { audience: JSON.stringify(input.audience) } : {}),
    });
    return await get(id);
  }

  async function remove(id: string) {
    await required(id);
    await change(id, ["draft", "sent", "cancelled"], {
      deleted_at: new Date(),
    });
    return { deleted: true as const };
  }

  async function duplicate(id: string, userId: string) {
    const row = await required(id);
    const { offerExpiresAt: _past, ...variables } = readVariables(
      row.variables,
    );
    return await create(
      {
        name: `${row.name.slice(0, 110)} (copy)`,
        description: row.description,
        templateId: row.template_id,
        variables,
        audience: whatsAppAudienceSchema.parse(row.audience),
      },
      userId,
    );
  }

  async function countAudience(
    audience: WhatsAppAudience,
  ): Promise<WhatsAppAudienceCountResponse> {
    const counts = await countPeople(database, WHATSAPP, audience);
    return {
      canGetIt: counts.get(null) ?? 0,
      leftOut: {
        noVerifiedNumber: counts.get("no_verified_number") ?? 0,
        notAgreed: counts.get("not_agreed") ?? 0,
        stopped: counts.get("stopped") ?? 0,
        usNumber: counts.get("us_number") ?? 0,
      },
    };
  }

  const previewAudience = (
    input: WhatsAppAudiencePreviewRequest,
  ): Promise<MarketingAudiencePreviewResponse> =>
    previewPeople(database, WHATSAPP, input);

  /** Why nothing at all can be sent now. */
  function assertCanSend() {
    assertSendingEnabled();
    if (
      context.services.whatsapp.mode !== "cloud" ||
      !context.meta.configured
    ) {
      throw new AppError(
        409,
        "WHATSAPP_NOT_CONFIGURED",
        "WhatsApp is not set up.",
      );
    }
  }

  /** Everything a send of this campaign needs, or why it can't go. */
  async function ready(row: CampaignRow) {
    assertCanSend();
    const variables = readVariables(row.variables);
    const loaded = await loadCampaignTemplate(
      context,
      row.template_id,
      variables,
    );
    const problem = campaignProblem(
      loaded.template,
      variables,
      loaded.headerFile,
    );
    if (problem) {
      throw new AppError(409, "WHATSAPP_CAMPAIGN_NOT_READY", problem);
    }
    return { ...loaded, variables };
  }

  /**
   * A template ready to try: the words typed, what the campaign has and the
   * template's examples. A button with nowhere chosen opens the home page.
   */
  async function trial(
    templateId: string,
    typed: Record<string, string>,
    saved: WhatsAppCampaignVariables = { values: {} },
    noLocation = "Choose the location.",
  ) {
    assertCanSend();
    const { template, headerFile } = await loadCampaignTemplate(
      context,
      templateId,
      saved,
    );
    if (template.draft?.header.type === "location" && !saved.location) {
      throw new AppError(409, "WHATSAPP_CAMPAIGN_NOT_READY", noLocation);
    }
    const variables = template.draft
      ? testVariables(template.draft, typed, saved)
      : saved;
    const problem = campaignProblem(
      template,
      variables,
      headerFile,
      new Date(),
      false,
    );
    if (problem) {
      throw new AppError(409, "WHATSAPP_CAMPAIGN_NOT_READY", problem);
    }
    return { template, headerFile, variables };
  }

  /** A number somebody typed for a test: refused where it must not go. */
  async function assertCanReceive(template: CampaignTemplate, phoneNo: string) {
    if (!/^\+[1-9]\d{7,14}$/u.test(phoneNo)) {
      throw new AppError(
        409,
        "WHATSAPP_INVALID_NUMBER",
        "Enter a valid mobile number with its country code.",
      );
    }
    if (template.category !== "marketing") return;
    assertNotUsNumber(phoneNo);
    if (await hasStoppedOffers(database, phoneNo)) {
      throw new AppError(
        409,
        "WHATSAPP_STOPPED",
        "This number has stopped our offers.",
      );
    }
  }

  /** To a given number, or to the signed-in staff member's own verified one. */
  async function test(
    id: string,
    userId: string,
    input: SendWhatsAppTestRequest = {},
  ) {
    const { phoneNo, values } = input ?? {};
    const row = await required(id);
    const loaded =
      phoneNo || values
        ? await trial(
            row.template_id,
            values ?? {},
            readVariables(row.variables),
          )
        : await ready(row);
    const { template, headerFile, variables } = loaded;
    if (phoneNo) {
      await assertCanReceive(template, phoneNo);
      return await deliverTest(
        { id, template, headerFile, variables },
        { phone_no: phoneNo, user_id: null },
        "",
      );
    }
    const person = await repository.findPerson(database, userId);
    if (!person?.phone_no || !person.phone_verified_at) {
      throw new AppError(
        409,
        "PHONE_NOT_VERIFIED",
        "Verify your own mobile number to send yourself a test.",
      );
    }
    assertNotUsNumber(person.phone_no);
    return await deliverTest(
      { id, template, headerFile, variables },
      { phone_no: person.phone_no, user_id: userId },
      person.display_name ?? "",
    );
  }

  function assertNotUsNumber(phoneNo: string) {
    if (isUsNumber(phoneNo)) {
      throw new AppError(
        409,
        "WHATSAPP_US_NUMBER",
        "Meta does not deliver offers to US numbers.",
      );
    }
  }

  /**
   * The message and its words for one person outside a campaign's own
   * sending, if today's limit allows one more.
   */
  async function prepare(
    {
      id,
      template,
      headerFile,
      variables,
    }: {
      /** The campaign's or the template's, for its tracked buttons. */
      id: string;
      template: CampaignTemplate;
      headerFile: HeaderFile | null;
      variables: WhatsAppCampaignVariables;
    },
    name: string,
  ) {
    if ((await context.quota()).left === 0) {
      throw new AppError(
        429,
        "WHATSAPP_DAILY_LIMIT",
        "Today's WhatsApp limit is used up. Try again later.",
      );
    }
    const draft = template.draft!;
    const person = {
      name,
      academyName: await repository.findAcademyName(database),
    };
    const message: WhatsAppTemplate = campaignMessage(
      { ...template, draft },
      variables,
      headerFile,
      person,
      (place) => createLinkToken({ kind: "test", id, place }),
    );
    return { message, words: templateWords(draft, variables, person) };
  }

  async function deliverTest(
    loaded: Parameters<typeof prepare>[0],
    to: { phone_no: string; user_id: string | null },
    name: string,
  ) {
    const { message, words } = await prepare(loaded, name);
    const result = await context.services.whatsapp.sendTemplate(
      to.phone_no,
      message,
    );
    await insertOutgoingMessages(database, [
      messageRecord(loaded.template, to, "campaign_test", result, words),
    ]);
    if (result.status === "failed") {
      throw new AppError(
        409,
        "WHATSAPP_SEND_FAILED",
        `WhatsApp refused the message: ${result.message}`,
      );
    }
    return { sent: true as const };
  }

  /** A template by itself, checked for this number and not yet sent. */
  async function forNumber(
    templateId: string,
    { phoneNo, values }: SendWhatsAppTemplateRequest,
  ) {
    const { template, headerFile, variables } = await trial(
      templateId,
      values ?? {},
      undefined,
      "A template with a location can only be sent in a campaign.",
    );
    await assertCanReceive(template, phoneNo);
    return { id: templateId, template, headerFile, variables };
  }

  /** A template by itself to any one number, with no campaign. */
  async function sendTemplate(
    templateId: string,
    input: SendWhatsAppTemplateRequest,
  ) {
    return await deliverTest(
      await forNumber(templateId, input),
      { phone_no: input.phoneNo, user_id: null },
      "",
    );
  }

  /** The same checks and message for a chat, which sends and logs it. */
  async function prepareTemplate(
    templateId: string,
    input: SendWhatsAppTemplateRequest,
  ) {
    const loaded = await forNumber(templateId, input);
    return { template: loaded.template, ...(await prepare(loaded, "")) };
  }

  async function schedule(id: string, scheduledAt: string) {
    await ready(await required(id));
    const at = new Date(scheduledAt);
    if (at <= new Date()) {
      throw new AppError(409, "WHATSAPP_PAST_TIME", "Pick a time from now on.");
    }
    await change(id, ["draft", "scheduled"], {
      status: "scheduled",
      scheduled_at: at,
      pause_reason: null,
    });
    return await get(id);
  }

  /** Lists the people and starts, in one transaction. */
  async function start(
    row: CampaignRow,
    from: readonly WhatsAppCampaignRowStatus[],
  ) {
    await database.transaction().execute(async (transaction) => {
      await change(
        row.id,
        from,
        { status: "sending", started_at: new Date(), pause_reason: null },
        transaction,
      );
      const added = await repository.insertRecipients(
        transaction,
        row.id,
        whatsAppAudienceSchema.parse(row.audience),
      );
      if (added === 0) {
        throw new AppError(
          409,
          "WHATSAPP_NOBODY_TO_SEND",
          "No one in this audience can get it yet.",
        );
      }
    });
  }

  async function sendNow(id: string) {
    const row = await required(id);
    await ready(row);
    await start(row, ["draft", "scheduled"]);
    return await get(id);
  }

  /** Back to a draft, to change what it says or who gets it. */
  async function unschedule(id: string) {
    const row = await required(id);
    await change(id, row.started_at ? ["scheduled"] : ["scheduled", "paused"], {
      status: "draft",
      scheduled_at: null,
      pause_reason: null,
    });
    return await get(id);
  }

  async function pause(id: string) {
    await required(id);
    await change(id, ["scheduled", "sending"], {
      status: "paused",
      pause_reason: null,
    });
    return await get(id);
  }

  async function resume(id: string) {
    const row = await required(id);
    await ready(row);
    if (row.started_at) {
      await change(id, ["paused"], { status: "sending", pause_reason: null });
    } else if (row.scheduled_at && row.scheduled_at > new Date()) {
      await change(id, ["paused"], { status: "scheduled", pause_reason: null });
    } else {
      await start(row, ["paused"]);
    }
    return await get(id);
  }

  async function cancel(id: string) {
    await required(id);
    await database.transaction().execute(async (transaction) => {
      await change(
        id,
        ["scheduled", "sending", "paused"],
        { status: "cancelled", finished_at: new Date(), pause_reason: null },
        transaction,
      );
      await repository.skipPending(transaction, id, {
        code: "CANCELLED",
        message: "The campaign was cancelled",
      });
    });
    return await get(id);
  }

  async function report(id: string): Promise<WhatsAppCampaignReportResponse> {
    return {
      campaign: await get(id),
      sales: await repository.salesFor(database, id),
      problems: await repository.listProblems(database, id),
    };
  }

  async function recipients(
    id: string,
    query: WhatsAppRecipientListQuery,
  ): Promise<WhatsAppRecipientListResponse> {
    await required(id);
    const rows = await repository.listRecipients(
      database,
      id,
      query,
      isCursorUuid(query.cursor) ? query.cursor : null,
    );
    const page = rows.slice(0, query.limit);
    const iso = (value: Date | null) => value?.toISOString() ?? null;
    return {
      recipients: page.map((row) => ({
        id: row.id,
        userId: row.user_id,
        name: row.name,
        phoneNo: row.phone_no,
        status: row.status,
        reason: row.last_error,
        sentAt: iso(row.sent_at),
        deliveredAt: iso(row.delivered_at),
        readAt: iso(row.read_at ?? row.clicked_at),
        clickedAt: iso(row.clicked_at),
        repliedAt: iso(row.replied_at),
        stoppedAt: iso(row.stopped_at),
      })),
      nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
    };
  }

  async function status(): Promise<WhatsAppMarketingStatusResponse> {
    const quota = await context.quota();
    return {
      connected: quota.info !== null,
      sendingEnabled: config.WHATSAPP_MARKETING_ENABLED,
      phoneNumber: quota.info?.displayPhoneNumber ?? null,
      verifiedName: quota.info?.verifiedName ?? null,
      quality: fromMetaQuality(quota.info?.qualityRating),
      dailyLimit: quota.limit,
      reservedForCodes: quota.reserve,
      usedLast24Hours: quota.used,
      leftNow: quota.left,
    };
  }

  const overview = (days: number): Promise<MarketingOverview> =>
    repository.overview(database, days);

  const leads = (query: MarketingLeadsQuery): Promise<MarketingLeadsResponse> =>
    listLeads(database, WHATSAPP, query);

  return {
    status,
    overview,
    leads,
    list,
    get,
    create,
    update,
    remove,
    duplicate,
    countAudience,
    previewAudience,
    test,
    sendTemplate,
    prepareTemplate,
    schedule,
    sendNow,
    unschedule,
    pause,
    resume,
    cancel,
    report,
    recipients,
  };
}

export type CampaignsService = ReturnType<typeof createCampaignsService>;
