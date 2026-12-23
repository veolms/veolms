import { sql, type Kysely } from "kysely";

/** The academy's own email templates, and a description for campaigns. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table marketing_email_templates (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      subject text not null default '',
      preheader text not null default '',
      blocks jsonb not null default '[]'::jsonb,
      design jsonb not null default '{}'::jsonb,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      deleted_at timestamptz
    )
  `.execute(database);
  await sql`
    create index idx_marketing_email_templates_recent
      on marketing_email_templates (updated_at desc) where deleted_at is null
  `.execute(database);
  for (const table of ["marketing_emails", "whatsapp_campaigns"]) {
    await sql`
      alter table ${sql.table(table)}
        add column description text not null default ''
    `.execute(database);
  }
}

export async function down(database: Kysely<unknown>): Promise<void> {
  for (const table of ["marketing_emails", "whatsapp_campaigns"]) {
    await sql`
      alter table ${sql.table(table)} drop column description
    `.execute(database);
  }
  await sql`drop table marketing_email_templates`.execute(database);
}
