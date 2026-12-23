import type { MarketingEmailTemplatesQuery } from "@veolms/contracts";
import type {
  DatabaseExecutor,
  MarketingEmailTemplateTable,
} from "@veolms/database";
import { sql, type Selectable } from "kysely";

import { containsPattern } from "../../lib/like-pattern.ts";

export type EmailTemplateRow = Selectable<MarketingEmailTemplateTable>;

export interface EmailTemplateContent {
  name: string;
  subject: string;
  preheader: string;
  blocks: unknown[];
  design: Record<string, unknown>;
}

const toColumns = ({
  blocks,
  design,
  ...rest
}: Partial<EmailTemplateContent>) => ({
  ...rest,
  ...(blocks ? { blocks: JSON.stringify(blocks) } : {}),
  ...(design ? { design: JSON.stringify(design) } : {}),
});

/** One more than asked for shows there are more. */
export async function listTemplates(
  database: DatabaseExecutor,
  query: MarketingEmailTemplatesQuery,
) {
  let statement = database
    .selectFrom("marketing_email_templates")
    .select(["id", "name", "subject", "design", "created_at", "updated_at"])
    .where("deleted_at", "is", null)
    .limit(query.limit + 1)
    .offset(query.offset);
  if (query.search) {
    const pattern = containsPattern(query.search);
    statement = statement.where((eb) =>
      eb.or([eb("name", "ilike", pattern), eb("subject", "ilike", pattern)]),
    );
  }
  statement =
    query.sort === "name"
      ? statement.orderBy(sql`lower(name)`)
      : statement.orderBy(
          query.sort === "newest" ? "created_at" : "updated_at",
          "desc",
        );
  return await statement.orderBy("id").execute();
}

export function findTemplate(database: DatabaseExecutor, id: string) {
  return database
    .selectFrom("marketing_email_templates")
    .selectAll()
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function insertTemplate(
  database: DatabaseExecutor,
  content: EmailTemplateContent,
  createdBy: string | null,
): Promise<EmailTemplateRow> {
  return await database
    .insertInto("marketing_email_templates")
    .values({
      name: content.name,
      subject: content.subject,
      preheader: content.preheader,
      blocks: JSON.stringify(content.blocks),
      design: JSON.stringify(content.design),
      created_by: createdBy,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function changeTemplate(
  database: DatabaseExecutor,
  id: string,
  change: Partial<EmailTemplateContent> & { deleted_at?: Date },
): Promise<EmailTemplateRow | undefined> {
  return await database
    .updateTable("marketing_email_templates")
    .set({ ...toColumns(change), updated_at: new Date() })
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .returningAll()
    .executeTakeFirst();
}
