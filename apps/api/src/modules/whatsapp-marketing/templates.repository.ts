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

export function lockTemplate(database: Executor, id: string) {
  return live(database).where("id", "=", id).forUpdate().executeTakeFirst();
}

export function findTemplatesByName(database: Executor, name: string) {
  return live(database).where("name", "=", name).execute();
}

export function listAllTemplates(database: Executor) {
  return live(database).execute();
}

/** By Meta's ID, or by name and language. */
export async function findTemplateForMeta(
  database: Executor,
  meta: {
    templateId: string | null;
    name: string | null;
    language: string | null;
  },
) {
  if (meta.name && meta.language) {
    const row = await live(database)
      .where("name", "=", meta.name)
      .where("language", "=", meta.language)
      .executeTakeFirst();
    if (row) return row;
  }
  return meta.templateId
    ? await live(database)
        .where("meta_template_id", "=", meta.templateId)
        .executeTakeFirst()
    : undefined;
}

export function listTemplates(
  database: Executor,
  query: WhatsAppTemplateListQuery,
  after: { at: Date; id: string } | null,
) {
  let statement = live(database)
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
  if (query.status) statement = statement.where("status", "=", query.status);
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
