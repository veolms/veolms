/**
 * Message templates: drafts kept here, reviewed and held by Meta. The sign-in
 * code template is locked (see whatsapp-marketing.context.ts).
 */
import {
  WHATSAPP_TEMPLATE_LIMITS,
  whatsAppTemplateDraftSchema,
  whatsAppTemplateProblems,
  type DuplicateWhatsAppTemplateRequest,
  type WhatsAppTemplateDetail,
  type WhatsAppTemplateDraft,
  type WhatsAppTemplateListQuery,
  type WhatsAppTemplateListResponse,
  type WhatsAppTemplateSummary,
  type WhatsAppTemplateSyncResponse,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import {
  fromMetaTemplate,
  type MetaTemplate,
  toMetaTemplate,
  WhatsAppManagementError,
} from "@veolms/services";

import { AppError } from "../../lib/errors.ts";
import { hasTrackedUrl, withTrackedUrls } from "./campaign-links.ts";
import { countCampaignsInUse, pauseCampaigns } from "./campaigns.repository.ts";
import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";
import {
  fromMetaQuality,
  fromMetaReason,
  fromMetaStatus,
} from "./meta-status.ts";
import type { TemplateMediaService } from "./template-media.service.ts";
import * as repository from "./templates.repository.ts";
import type { TemplateRow } from "./templates.repository.ts";
import {
  askMeta,
  assertUnlocked,
  isLockedName,
  TEMPLATE_GONE,
  type WhatsAppMarketingContext,
} from "./whatsapp-marketing.context.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const L = WHATSAPP_TEMPLATE_LIMITS;

export function readDraft(value: unknown): WhatsAppTemplateDraft | null {
  const parsed = whatsAppTemplateDraftSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What Meta still allows for an approved template. */
function editsLeft(row: TemplateRow, now = Date.now()) {
  if (row.status !== "approved") return null;
  const since = (ms: number) =>
    row.edited_at.filter((at) => at.getTime() > now - ms).length;
  return {
    today: Math.max(0, L.editsPer24Hours - since(DAY_MS)),
    month: Math.max(0, L.editsPer30Days - since(30 * DAY_MS)),
  };
}

const NO_SENDS = { sent: 0, read: 0 };

/** The body's first words, for one made in Meta from Meta's own parts. */
function excerptOf(row: TemplateRow): string {
  const body =
    readDraft(row.draft)?.body ??
    (row.components as { type?: string; text?: string }[] | null)?.find(
      (part) => part.type?.toUpperCase() === "BODY",
    )?.text ??
    "";
  return body.replace(/\s+/gu, " ").trim().slice(0, 120);
}

function summary(
  row: TemplateRow,
  sends: Map<string, { sent: number; read: number }>,
): WhatsAppTemplateSummary {
  const locked = isLockedName(row.name);
  return {
    id: row.id,
    name: row.name,
    language: row.language,
    category: row.category,
    kind: row.kind,
    status: row.status,
    quality: row.quality,
    rejectionReason: row.rejection_reason,
    statusDetail: row.status_detail,
    locked,
    editable: !locked && row.draft !== null,
    excerpt: excerptOf(row),
    updatedAt: row.updated_at.toISOString(),
    deletedAt: row.deleted_at?.toISOString() ?? null,
    ...(sends.get(row.id) ?? NO_SENDS),
  };
}

async function detail(
  database: DatabaseExecutor,
  row: TemplateRow,
): Promise<WhatsAppTemplateDetail> {
  const [sends, inUse] = await Promise.all([
    repository.countSends(database, [row.id]),
    countCampaignsInUse(database, [row.id]),
  ]);
  return {
    ...summary(row, sends),
    inUse,
    metaTemplateId: row.meta_template_id,
    draft: readDraft(row.draft),
    editsLeft: editsLeft(row),
    components: row.components as Record<string, unknown>[],
    headerMediaUrl: row.header_media_url,
    submittedAt: row.submitted_at?.toISOString() ?? null,
    lastSyncedAt: row.last_synced_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

const headerUrl = (draft: WhatsAppTemplateDraft) =>
  "mediaId" in draft.header && draft.header.mediaId ? draft.header.url : null;

/** The columns a draft decides. */
function draftColumns(draft: WhatsAppTemplateDraft) {
  return {
    name: draft.name,
    language: draft.language,
    category: draft.category,
    kind: draft.kind,
    draft: JSON.stringify(draft),
    header_media_url: headerUrl(draft),
  };
}

const nameTaken = () =>
  new AppError(
    409,
    "WHATSAPP_TEMPLATE_NAME_TAKEN",
    "A template with this name and language already exists.",
  );

/** Meta holds a deleted template's name for weeks, and says so in its own words. */
async function unlessHeld<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof WhatsAppManagementError &&
      /being deleted/iu.test(error.message)
    ) {
      throw new AppError(
        409,
        "WHATSAPP_TEMPLATE_NAME_HELD",
        "This name was used by a deleted template. Choose another name.",
      );
    }
    throw error;
  }
}

async function unlessTaken<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw nameTaken();
    throw error;
  }
}

/**
 * The parts of a draft Meta's list can tell apart: without files, examples
 * and what only we keep.
 */
function comparable(draft: WhatsAppTemplateDraft): string {
  return JSON.stringify(draft, (key, value: unknown) => {
    if (
      ["samples", "sample", "optOut", "tracked", "validitySeconds"].includes(
        key,
      )
    ) {
      return undefined;
    }
    const header = value as { mediaId?: string; type?: string } | null;
    return header?.mediaId !== undefined ? { type: header.type } : value;
  });
}

/** Meta's version of a draft, keeping what only we know about it. */
function mergeDraft(
  own: WhatsAppTemplateDraft | null,
  listed: WhatsAppTemplateDraft | null,
): WhatsAppTemplateDraft | null {
  if (!own || !listed) return listed;
  const asMetaSeesIt = fromMetaTemplate(toMetaTemplate(own));
  if (asMetaSeesIt && comparable(asMetaSeesIt) === comparable(listed)) {
    return own;
  }
  const keep = (
    before: WhatsAppTemplateDraft["header"] | undefined,
    after: WhatsAppTemplateDraft["header"],
  ) =>
    before && "mediaId" in before && before.type === after.type
      ? before
      : after;
  return {
    ...listed,
    header: keep(own.header, listed.header),
    cards: listed.cards.map((card, index) => ({
      ...card,
      header: keep(own.cards[index]?.header, card.header),
    })),
  };
}

export function createTemplatesService(
  context: WhatsAppMarketingContext,
  media: TemplateMediaService,
) {
  const { database, meta } = context;

  async function required(id: string): Promise<TemplateRow> {
    const row = await repository.findTemplate(database, id);
    if (!row) {
      throw new AppError(404, "NOT_FOUND", "That template was not found.");
    }
    return row;
  }

  /** A deleted one too, to look at or make again. */
  async function kept(id: string): Promise<TemplateRow> {
    const row = await repository.findAnyTemplate(database, id);
    if (!row) {
      throw new AppError(404, "NOT_FOUND", "That template was not found.");
    }
    return row;
  }

  /** The files and addresses only the server knows, filled in. */
  const resolved = async (input: WhatsAppTemplateDraft, atMeta = false) =>
    withTrackedUrls(await media.resolveDraft(input), atMeta);

  async function list(
    query: WhatsAppTemplateListQuery,
  ): Promise<WhatsAppTemplateListResponse> {
    const rows = await repository.listTemplates(
      database,
      query,
      decodeCursor(query.cursor),
    );
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const sends = await repository.countSends(
      database,
      page.map((row) => row.id),
    );
    return {
      templates: page.map((row) => summary(row, sends)),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor(last.updated_at, last.id)
          : null,
    };
  }

  async function get(
    id: string,
    deleted: boolean,
  ): Promise<WhatsAppTemplateDetail> {
    return await detail(
      database,
      deleted ? await kept(id) : await required(id),
    );
  }

  /** One ready to send; any other is as good as not there. */
  async function getApproved(id: string): Promise<WhatsAppTemplateDetail> {
    const row = await required(id);
    if (row.status !== "approved") {
      throw new AppError(404, "NOT_FOUND", "That template was not found.");
    }
    return await detail(database, row);
  }

  async function create(
    input: WhatsAppTemplateDraft,
    userId: string,
  ): Promise<WhatsAppTemplateDetail> {
    assertUnlocked(input.name);
    const draft = await resolved(input);
    const row = await unlessTaken(() =>
      repository.insertTemplate(database, {
        ...draftColumns(draft),
        meta_template_id: null,
        rejection_reason: null,
        status_detail: null,
        submitted_at: null,
        last_synced_at: null,
        deleted_at: null,
        created_by: userId,
      }),
    );
    return await detail(database, row);
  }

  async function update(
    id: string,
    input: WhatsAppTemplateDraft,
  ): Promise<WhatsAppTemplateDetail> {
    const row = await required(id);
    assertUnlocked(row.name);
    assertUnlocked(input.name);
    if (row.meta_template_id) {
      throw new AppError(
        409,
        "WHATSAPP_TEMPLATE_SUBMITTED",
        "This template is with Meta. Submit your changes for review instead.",
      );
    }
    const draft = await resolved(input);
    return await detail(
      database,
      await unlessTaken(() =>
        repository.updateTemplate(database, id, draftColumns(draft)),
      ),
    );
  }

  /** Refuses what Meta would, before anything is uploaded. */
  function assertSubmittable(row: TemplateRow, draft: WhatsAppTemplateDraft) {
    assertUnlocked(row.name);
    assertUnlocked(draft.name);
    const errors = whatsAppTemplateProblems(draft).filter(
      (problem) => problem.severity === "error",
    );
    if (errors.length) {
      throw new AppError(
        422,
        "WHATSAPP_TEMPLATE_INVALID",
        errors[0]!.message,
        errors.map((problem) => ({
          path: `/${problem.field.replaceAll(".", "/")}`,
          message: problem.message,
        })),
      );
    }
    if (!row.meta_template_id) return;
    if (!["approved", "rejected", "paused"].includes(row.status)) {
      throw new AppError(
        409,
        "WHATSAPP_TEMPLATE_NOT_EDITABLE",
        "Only an active, rejected or paused template can be edited.",
      );
    }
    if (draft.name !== row.name || draft.language !== row.language) {
      throw new AppError(
        409,
        "WHATSAPP_TEMPLATE_NOT_EDITABLE",
        "The name and language can't be changed. Duplicate the template instead.",
      );
    }
    if (row.status === "approved" && draft.category !== row.category) {
      throw new AppError(
        409,
        "WHATSAPP_TEMPLATE_NOT_EDITABLE",
        "The category of an active template can't be changed.",
      );
    }
    const left = editsLeft(row);
    if (left && (left.today === 0 || left.month === 0)) {
      throw new AppError(
        409,
        "WHATSAPP_EDIT_LIMIT",
        left.month === 0
          ? "Meta allows 10 edits of an active template in 30 days. Try again later."
          : "Meta allows one edit of an active template a day. Try again tomorrow.",
      );
    }
  }

  async function submit(
    id: string,
    input: WhatsAppTemplateDraft,
  ): Promise<WhatsAppTemplateDetail> {
    const before = await required(id);
    assertSubmittable(before, input);
    const draft = await resolved(input, before.meta_template_id !== null);
    const saved = await askMeta(async () => {
      const handles = {
        header: await media.sampleHandle(draft.header),
        cards: [] as (string | undefined)[],
      };
      for (const card of draft.cards) {
        handles.cards.push(await media.sampleHandle(card.header));
      }
      const body = toMetaTemplate(draft, handles);
      // Locked while Meta answers: a second submit waits and then sees this
      // one's result, and Meta's review webhook applies after it.
      return await unlessTaken(() =>
        database.transaction().execute(async (transaction) => {
          const row = await repository.lockTemplate(transaction, id);
          if (!row) {
            throw new AppError(
              404,
              "NOT_FOUND",
              "That template was not found.",
            );
          }
          assertSubmittable(row, draft);
          // Taking the name here first, so Meta is not asked for one we hold.
          await repository.updateTemplate(transaction, id, {
            name: draft.name,
            language: draft.language,
          });
          let metaId = row.meta_template_id;
          let status: TemplateRow["status"] = "pending";
          let category = draft.category;
          if (!metaId) {
            const created = await unlessHeld(() => meta.createTemplate(body));
            metaId = created.id;
            status = fromMetaStatus(created.status) ?? "pending";
            const answered = created.category?.toLowerCase();
            if (answered === "marketing" || answered === "utility") {
              category = answered;
            }
          } else {
            const { name: _name, language: _language, ...changes } = body;
            await meta.editTemplate(metaId, {
              ...changes,
              ...(row.status === "approved" ? { category: undefined } : {}),
            });
          }
          return await repository.updateTemplate(transaction, id, {
            ...draftColumns({ ...draft, category }),
            meta_template_id: metaId,
            components: JSON.stringify(body.components),
            status,
            rejection_reason: null,
            status_detail: null,
            submitted_at: new Date(),
            ...(row.status === "approved"
              ? {
                  edited_at: [
                    ...row.edited_at.filter(
                      (at) => at.getTime() > Date.now() - 30 * DAY_MS,
                    ),
                    new Date(),
                  ],
                }
              : {}),
          });
        }),
      );
    });
    return await detail(database, saved);
  }

  async function duplicate(
    id: string,
    input: DuplicateWhatsAppTemplateRequest,
    userId: string,
  ): Promise<WhatsAppTemplateDetail> {
    const draft = readDraft((await kept(id)).draft);
    if (!draft) {
      throw new AppError(
        409,
        "WHATSAPP_TEMPLATE_NOT_EDITABLE",
        "This template has parts that can't be edited here.",
      );
    }
    return await create(
      {
        ...draft,
        name: input.name ?? draft.name,
        language: input.language ?? draft.language,
      },
      userId,
    );
  }

  /** Deletes it at Meta first; our row stays as the record of it. */
  async function remove(id: string, allLanguages: boolean, userId: string) {
    const row = await required(id);
    assertUnlocked(row.name);
    const rows =
      allLanguages && row.name
        ? await repository.findTemplatesByName(database, row.name)
        : [row];
    const ids = rows.map((item) => item.id);
    if (await countCampaignsInUse(database, ids)) {
      throw new AppError(
        409,
        "WHATSAPP_TEMPLATE_IN_USE",
        "A message is using this template. Cancel it first.",
      );
    }
    const atMeta = rows.flatMap((item) => item.meta_template_id ?? []);
    if (atMeta.length) {
      await askMeta(async () => {
        try {
          await meta.deleteTemplate(
            row.name,
            allLanguages ? undefined : atMeta[0],
          );
        } catch (error) {
          // Already deleted in Meta is as good as deleted now.
          const listed = await meta.listTemplates();
          if (listed.some((item) => atMeta.includes(item.id))) throw error;
        }
      });
    }
    for (const item of ids) {
      await repository.updateTemplate(database, item, {
        deleted_at: new Date(),
        deleted_by: userId,
      });
    }
    return { deleted: true as const };
  }

  /** Columns read from one template of Meta's list. */
  function listedColumns(listed: MetaTemplate, row: TemplateRow | undefined) {
    const read = fromMetaTemplate(listed);
    const draft = mergeDraft(readDraft(row?.draft), read && asTracked(read));
    const listedCategory = listed.category.toLowerCase();
    const category: TemplateRow["category"] =
      listedCategory === "utility" || listedCategory === "authentication"
        ? listedCategory
        : "marketing";
    const status = fromMetaStatus(listed.status) ?? row?.status ?? "pending";
    return {
      meta_template_id: listed.id,
      name: listed.name,
      language: listed.language,
      category,
      kind: draft?.kind ?? ("standard" as const),
      draft: draft ? JSON.stringify(draft) : null,
      components: JSON.stringify(listed.components ?? []),
      status,
      quality: fromMetaQuality(listed.quality_score?.score),
      rejection_reason:
        status === "rejected" ? fromMetaReason(listed.rejected_reason) : null,
      header_media_url:
        (draft && headerUrl(draft)) ?? row?.header_media_url ?? null,
      last_synced_at: new Date(),
    };
  }

  /** Brings the list up to date with what Meta holds. */
  async function sync(): Promise<WhatsAppTemplateSyncResponse> {
    const listed = await askMeta(() => meta.listTemplates());
    const counts = { added: 0, updated: 0, removed: 0 };
    await database.transaction().execute(async (transaction) => {
      const seen = new Set<string>();
      for (const template of listed) {
        const row = await repository.findTemplateForMeta(transaction, {
          templateId: template.id,
          name: template.name,
          language: template.language,
        });
        if (row === "deleted") continue;
        // One we don't have, on its way out: nothing to add.
        if (!row && fromMetaStatus(template.status) === "pending_deletion") {
          continue;
        }
        const values = listedColumns(template, row);
        if (row) {
          seen.add(row.id);
          const changed =
            row.deleted_at !== null ||
            row.meta_template_id !== values.meta_template_id ||
            row.status !== values.status ||
            row.quality !== values.quality ||
            row.category !== values.category ||
            comparableJson(row.draft) !==
              comparableJson(values.draft && JSON.parse(values.draft));
          if (changed) counts.updated += 1;
          await repository.updateTemplate(transaction, row.id, {
            ...values,
            deleted_at: null,
            // An unchanged template keeps its place in the list.
            updated_at: changed ? new Date() : row.updated_at,
          });
        } else {
          const added = await repository.insertTemplate(transaction, {
            ...values,
            status_detail: null,
            submitted_at: null,
            created_by: null,
            deleted_at: null,
          });
          seen.add(added.id);
          counts.added += 1;
        }
        const rowId = row?.id;
        if (
          rowId &&
          values.status !== "approved" &&
          values.status !== "pending"
        ) {
          await pauseCampaigns(
            transaction,
            rowId,
            "The template is not active.",
          );
        }
      }
      for (const row of await repository.listAllTemplates(transaction)) {
        if (!row.meta_template_id || seen.has(row.id)) continue;
        await repository.updateTemplate(transaction, row.id, {
          deleted_at: new Date(),
        });
        await pauseCampaigns(transaction, row.id, TEMPLATE_GONE);
        counts.removed += 1;
      }
    });
    return counts;
  }

  return {
    list,
    get,
    getApproved,
    create,
    update,
    submit,
    duplicate,
    remove,
    sync,
  };
}

const comparableJson = (value: unknown) => {
  const draft = readDraft(value);
  return draft ? JSON.stringify(draft) : "";
};

/** A website button that points to our own click page is a tracked one. */
function asTracked(draft: WhatsAppTemplateDraft): WhatsAppTemplateDraft {
  const mark = (buttons: WhatsAppTemplateDraft["buttons"]) =>
    buttons.map((button) =>
      button.type === "url" && hasTrackedUrl(button.url)
        ? { ...button, tracked: true }
        : button,
    );
  return {
    ...draft,
    buttons: mark(draft.buttons),
    cards: draft.cards.map((card) => ({
      ...card,
      buttons: mark(card.buttons),
    })),
  };
}

export type TemplatesService = ReturnType<typeof createTemplatesService>;
