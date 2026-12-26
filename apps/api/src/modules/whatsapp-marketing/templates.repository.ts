import type { WhatsAppTemplateListQuery } from "@veolms/contracts";
import type {
  DatabaseExecutor as Executor,
  WhatsAppTemplateTable,
} from "@veolms/database";
import type { Insertable, Selectable, Updateable } from "kysely";

import { exactCursorTimestamp } from "../../lib/keyset.ts";
import { containsPattern } from "../../lib/like-pattern.ts";

export type TemplateRow = Selectable<WhatsAppTemplateTable>;
export type TemplateValues = Updateable<WhatsAppTemplateTable>;

const live = (database: Executor) =>
  database
    .selectFrom("whatsapp_templates")
    .selectAll()
    .where("deleted_at", "is", null);

export function findTemplate(database: Executor, id: string) {
  return live(database).where("id", "=", id).executeTakeFirst();
}

/** Deleted ones too: our record of them stays. */
export function findAnyTemplate(database: Executor, id: string) {
  return database
    .selectFrom("whatsapp_templates")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

export function lockTemplate(database: Executor, id: string) {
  return live(database).where("id", "=", id).forUpdate().executeTakeFirst();
}

export function findTemplatesByName(database: Executor, name: string) {
  return live(database).where("name", "=", name).execute();
}

export function listAllTemplates(database: Executor) {
  return live(database).execute();
}

/**
 * Our row for one of Meta's templates, by its ID or else its name and
 * language. "deleted": it was deleted from here, and Meta still lists it or
 * reports about it for a while.
 */
export async function findTemplateForMeta(
  database: Executor,
  meta: {
    templateId: string | null;
    name: string | null;
    language: string | null;
  },
): Promise<TemplateRow | "deleted" | undefined> {
  const known = meta.templateId
    ? await database
        .selectFrom("whatsapp_templates")
        .selectAll()
        .where("meta_template_id", "=", meta.templateId)
        .executeTakeFirst()
    : undefined;
  if (known?.deleted_by) return "deleted";
  if (known && !known.deleted_at) return known;
  const named =
    meta.name && meta.language
      ? await live(database)
          .where("name", "=", meta.name)
          .where("language", "=", meta.language)
          .executeTakeFirst()
      : undefined;
  if (!known) return named;
  // It had only dropped out of Meta's list. An ID belongs to one row, so a
  // newer row of the same name takes it over.
  if (!named) return known;
  await updateTemplate(database, known.id, { meta_template_id: null });
  return named;
}

export function listTemplates(
  database: Executor,
  query: WhatsAppTemplateListQuery,
  after: { at: Date; id: string } | null,
) {
  const deleted = query.status === "deleted";
  let statement = (
    deleted
      ? // A draft Meta never had leaves nothing worth listing.
        database
          .selectFrom("whatsapp_templates")
          .selectAll()
          .where("deleted_at", "is not", null)
          .where("meta_template_id", "is not", null)
      : live(database)
  )
    .orderBy("updated_at", "desc")
    .orderBy("id", "desc")
    .limit(query.limit + 1);
  if (query.search) {
    statement = statement.where(
      "name",
      "ilike",
      containsPattern(query.search.replaceAll(" ", "_")),
    );
  }
  if (query.category) {
    statement = statement.where("category", "=", query.category);
  }
  if (query.language) {
    statement = statement.where("language", "=", query.language);
  }
  if (query.status && query.status !== "deleted") {
    statement = statement.where("status", "=", query.status);
  }
  if (after) {
    const at = exactCursorTimestamp(
      ["whatsapp_templates"],
      "updated_at",
      after.id,
      after.at,
    );
    statement = statement.where((eb) =>
      eb.or([
        eb("updated_at", "<", at),
        eb.and([eb("updated_at", "=", at), eb("id", "<", after.id)]),
      ]),
    );
  }
  return statement.execute();
}

/** Messages sent with each template from here, and how many were opened. */
export async function countSends(
  database: Executor,
  templateIds: readonly string[],
): Promise<Map<string, { sent: number; read: number }>> {
  if (templateIds.length === 0) return new Map();
  const rows = await database
    .selectFrom("whatsapp_campaigns as c")
    .innerJoin("whatsapp_campaign_recipients as r", "r.campaign_id", "c.id")
    .select("c.template_id")
    .select(({ fn }) => [
      fn
        .countAll()
        .filterWhere("r.status", "in", ["sent", "delivered", "read"])
        .as("sent"),
      fn
        .countAll()
        .filterWhere((eb) =>
          eb.or([
            eb("r.status", "=", "read"),
            eb("r.clicked_at", "is not", null),
          ]),
        )
        .as("read"),
    ])
    .where("c.template_id", "in", [...templateIds])
    .groupBy("c.template_id")
    .execute();
  return new Map(
    rows.map((row) => [
      row.template_id,
      { sent: Number(row.sent), read: Number(row.read) },
    ]),
  );
}

export function insertTemplate(
  database: Executor,
  values: Insertable<WhatsAppTemplateTable>,
) {
  return database
    .insertInto("whatsapp_templates")
    .values(values)
    .returningAll()
    .executeTakeFirstOrThrow();
}

export function updateTemplate(
  database: Executor,
  id: string,
  values: TemplateValues,
) {
  return database
    .updateTable("whatsapp_templates")
    .set({ updated_at: new Date(), ...values })
    .where("id", "=", id)
    .returningAll()
    .executeTakeFirstOrThrow();
}

export function findMedia(database: Executor, ids: readonly string[]) {
  return database
    .selectFrom("whatsapp_template_media")
    .selectAll()
    .where("id", "in", ids.length ? [...ids] : [null as unknown as string])
    .where("completed_at", "is not", null)
    .execute();
}

export function findUpload(database: Executor, id: string) {
  return database
    .selectFrom("whatsapp_template_media")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

export async function insertUpload(
  database: Executor,
  values: {
    id: string;
    kind: "image" | "video" | "document";
    content_type: string;
    size: number;
    file_name: string;
    storage_key: string;
    created_by: string;
  },
) {
  await database
    .insertInto("whatsapp_template_media")
    .values({ ...values, url: null, completed_at: null })
    .execute();
}

export async function completeUpload(
  database: Executor,
  id: string,
  values: { url: string; size: number },
) {
  await database
    .updateTable("whatsapp_template_media")
    .set({ ...values, completed_at: new Date() })
    .where("id", "=", id)
    .execute();
}
