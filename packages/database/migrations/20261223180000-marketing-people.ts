import { sql, type Kysely } from "kysely";

/**
 * People from outside the academy in saved lists, who can be sent campaigns
 * like students can. Each list keeps who confirmed that its people agreed. An
 * outsider has no account, so a copy keeps their name and place in the list,
 * and their unsubscribe is kept by address.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table marketing_lists (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      source text not null check (source in ('csv', 'json', 'manual')),
      consent_confirmed_by uuid references users (id) on delete set null,
      consent_confirmed_at timestamptz not null default current_timestamp,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index idx_marketing_lists_recent on marketing_lists (created_at desc, id desc)
  `.execute(database);
  await sql`
    create table marketing_list_people (
      id uuid primary key default gen_random_uuid(),
      list_id uuid not null references marketing_lists (id) on delete cascade,
      name text not null default '',
      -- Lower case.
      email text,
      -- E.164, with the "+".
      phone_no text,
      created_at timestamptz not null default current_timestamp,
      check (email is not null or phone_no is not null)
    )
  `.execute(database);
  await sql`
    create unique index marketing_list_people_email on marketing_list_people (list_id, email)
      where email is not null
  `.execute(database);
  await sql`
    create unique index marketing_list_people_phone on marketing_list_people (list_id, phone_no)
      where phone_no is not null
  `.execute(database);
  await sql`
    create table marketing_email_optouts (
      email text primary key,
      opted_out_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  await sql`
    alter table marketing_email_recipients
      alter column user_id drop not null,
      add column person_id uuid,
      add column person_name text,
      add constraint marketing_email_recipients_whose
        check (user_id is not null or person_id is not null)
  `.execute(database);
  await sql`
    create unique index marketing_email_recipients_outsider
      on marketing_email_recipients (email_id, email) where user_id is null
  `.execute(database);
  await sql`
    alter table whatsapp_campaign_recipients
      add column person_id uuid,
      add column person_name text
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table whatsapp_campaign_recipients
      drop column person_name,
      drop column person_id
  `.execute(database);
  // Copies to outsiders can't be kept without an account.
  await sql`
    delete from marketing_email_recipients where user_id is null
  `.execute(database);
  await sql`drop index marketing_email_recipients_outsider`.execute(database);
  await sql`
    alter table marketing_email_recipients
      drop constraint marketing_email_recipients_whose,
      drop column person_name,
      drop column person_id,
      alter column user_id set not null
  `.execute(database);
  await sql`drop table marketing_email_optouts`.execute(database);
  await sql`drop table marketing_list_people`.execute(database);
  await sql`drop table marketing_lists`.execute(database);
}
