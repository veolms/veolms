import { sql, type Kysely } from "kysely";

/**
 * What the mail provider reports about each marketing email: delivered,
 * bounced or marked as spam. And why a send paused itself.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table marketing_email_recipients
      add column if not exists delivered_at timestamptz,
      add column if not exists bounced_at timestamptz,
      add column if not exists bounce_type text
        check (bounce_type in ('hard', 'soft')),
      add column if not exists complained_at timestamptz
  `.execute(database);
  await sql`
    alter table marketing_emails
      add column if not exists pause_reason text
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table marketing_emails drop column if exists pause_reason
  `.execute(database);
  await sql`
    alter table marketing_email_recipients
      drop column if exists complained_at,
      drop column if exists bounce_type,
      drop column if exists bounced_at,
      drop column if exists delivered_at
  `.execute(database);
}
