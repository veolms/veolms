import { sql, type Kysely } from "kysely";

/**
 * `ai_settings.share_confusion_summaries`: whether what learners find hard
 * may go to the AI apps staff connect. Each of those belongs to whatever
 * company the person uses, so it is off until an admin turns it on.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table ai_settings
      add column if not exists share_confusion_summaries boolean not null default false
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table ai_settings drop column if exists share_confusion_summaries
  `.execute(database);
}
