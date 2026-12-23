import { sql, type Kysely } from "kysely";

const RECENT = [
  ["whatsapp_campaign_recipients", "sent_at"],
  ["whatsapp_campaign_recipients", "clicked_at"],
  ["whatsapp_campaign_recipients", "replied_at"],
  ["marketing_email_recipients", "sent_at"],
  ["marketing_email_recipients", "clicked_at"],
] as const;

/**
 * Taps on a WhatsApp message's tracked links, who deleted a template from
 * here (its row stays as our record), and quick reads of recent results.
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
  // For a period's numbers and leads, by when it was sent and answered.
  for (const [table, column] of RECENT) {
    await sql`
      create index if not exists ${sql.id(`idx_${table}_${column}`)}
        on ${sql.table(table)} (${sql.ref(column)})
        where ${sql.ref(column)} is not null
    `.execute(database);
  }
}

export async function down(database: Kysely<unknown>): Promise<void> {
  for (const [table, column] of RECENT) {
    await sql`drop index if exists ${sql.id(`idx_${table}_${column}`)}`.execute(
      database,
    );
  }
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
