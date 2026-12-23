import { sql, type Kysely } from "kysely";

/**
 * Taps on a WhatsApp message's tracked links, and who deleted a template
 * from here (its row stays as our record).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table whatsapp_campaign_recipients
      add column if not exists clicked_at timestamptz,
      add column if not exists click_count integer not null default 0
  `.execute(database);
  await sql`
    alter table whatsapp_templates
      add column if not exists deleted_by uuid
        references users(id) on delete set null
  `.execute(database);
  // For each template's own numbers in the list.
  await sql`
    create index if not exists idx_whatsapp_campaigns_template
      on whatsapp_campaigns (template_id)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists idx_whatsapp_campaigns_template`.execute(
    database,
  );
  await sql`
    alter table whatsapp_templates drop column if exists deleted_by
  `.execute(database);
  await sql`
    alter table whatsapp_campaign_recipients
      drop column if exists click_count,
      drop column if exists clicked_at
  `.execute(database);
}
