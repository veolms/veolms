import { sql, type Kysely } from "kysely";

/**
 * Checkout reminders as a per-order, two-step sequence
 * (docs/prd/checkout-reminders-v1.md, 5.1).
 *
 * - A recipient row gets its own `id` (the primary key), so one person can
 *   have one row per unpaid order: `order_id`, `step`, `skip_reason` and
 *   `coupon_id` hang off it. Rows without an order stay once per person.
 * - An automation's email is unique per `(automation_key, step)`.
 * - Pending checkout rows of the old per-person flow are retired.
 *
 * On a database that already keeps academies apart (the tables carry
 * `academy_id`, behind forced row-level security), the unique rules are
 * built per academy from the start: two academies that each opened the same
 * automation would otherwise collide on a global rule. The rows this
 * migration changes are reached across every academy (`app.academy_id` set
 * to `*` for the migration's transaction), as the owner running it is under
 * the forced policies too.
 *
 * Every statement can be run again.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  const recipientsPerAcademy = await hasAcademy(
    database,
    "marketing_email_recipients",
  );
  const emailsPerAcademy = await hasAcademy(database, "marketing_emails");
  const recipientAcademy = recipientsPerAcademy ? sql`academy_id, ` : sql``;
  const emailAcademy = emailsPerAcademy ? sql`academy_id, ` : sql``;

  await sql`
    alter table marketing_email_recipients
      add column if not exists id uuid not null default gen_random_uuid(),
      add column if not exists order_id uuid references orders (id) on delete set null,
      add column if not exists step smallint not null default 1,
      add column if not exists skip_reason text,
      add column if not exists coupon_id uuid references coupons (id) on delete set null
  `.execute(database);
  await sql`
    alter table marketing_email_recipients
      drop constraint if exists marketing_email_recipients_pkey
  `.execute(database);
  await sql`
    alter table marketing_email_recipients
      add constraint marketing_email_recipients_pkey primary key (id)
  `.execute(database);
  await sql`
    create unique index if not exists marketing_email_recipients_person
      on marketing_email_recipients (${recipientAcademy}email_id, user_id)
      where order_id is null
  `.execute(database);
  await sql`
    create unique index if not exists marketing_email_recipients_order
      on marketing_email_recipients (${recipientAcademy}email_id, order_id)
      where order_id is not null
  `.execute(database);
  await sql`
    create index if not exists marketing_email_recipients_order_id
      on marketing_email_recipients (order_id)
      where order_id is not null
  `.execute(database);
  // Coupon lists leave reminder coupons out by looking them up here, and a
  // deleted coupon clears its recipients: both by coupon.
  await sql`
    create index if not exists marketing_email_recipients_coupon_id
      on marketing_email_recipients (coupon_id)
      where coupon_id is not null
  `.execute(database);
  await sql`
    create index if not exists marketing_email_recipients_user_sent
      on marketing_email_recipients (user_id, sent_at)
      where sent_at is not null
  `.execute(database);

  await sql`
    alter table marketing_emails
      add column if not exists step smallint not null default 1
  `.execute(database);
  await sql`drop index if exists marketing_emails_automation_key`.execute(
    database,
  );
  await sql`
    create unique index if not exists marketing_emails_automation_key
      on marketing_emails (${emailAcademy}automation_key, step)
      where automation_key is not null and deleted_at is null
  `.execute(database);

  await sql`
    create index if not exists idx_orders_unpaid_created
      on orders (created_at)
      where status in ('pending', 'payment_failed', 'cancelled', 'expired')
  `.execute(database);

  await acrossAcademies(
    database,
    recipientsPerAcademy || emailsPerAcademy,
    async () => {
      await sql`
      update marketing_email_recipients r
      set status = 'skipped', skip_reason = 'migrated', locked_until = null
      from marketing_emails m
      where m.id = r.email_id
        and m.automation_key = 'checkout_reminder'
        and r.status = 'pending'
        and r.order_id is null
    `.execute(database);
    },
  );
}

export async function down(database: Kysely<unknown>): Promise<void> {
  const recipientsPerAcademy = await hasAcademy(
    database,
    "marketing_email_recipients",
  );
  const emailsPerAcademy = await hasAcademy(database, "marketing_emails");
  const emailAcademy = emailsPerAcademy ? sql`academy_id, ` : sql``;

  await acrossAcademies(
    database,
    recipientsPerAcademy || emailsPerAcademy,
    async () => {
      await sql`
        delete from marketing_email_recipients where order_id is not null
      `.execute(database);
      await sql`delete from marketing_emails where step <> 1`.execute(database);
    },
  );

  await sql`drop index if exists idx_orders_unpaid_created`.execute(database);
  await sql`drop index if exists marketing_email_recipients_person`.execute(
    database,
  );
  await sql`drop index if exists marketing_email_recipients_order`.execute(
    database,
  );
  await sql`drop index if exists marketing_email_recipients_order_id`.execute(
    database,
  );
  await sql`drop index if exists marketing_email_recipients_coupon_id`.execute(
    database,
  );
  await sql`drop index if exists marketing_email_recipients_user_sent`.execute(
    database,
  );

  await sql`
    alter table marketing_email_recipients
      drop constraint if exists marketing_email_recipients_pkey
  `.execute(database);
  await sql`
    alter table marketing_email_recipients
      add constraint marketing_email_recipients_pkey primary key (email_id, user_id)
  `.execute(database);
  await sql`drop index if exists marketing_emails_automation_key`.execute(
    database,
  );
  await sql`
    create unique index if not exists marketing_emails_automation_key
      on marketing_emails (${emailAcademy}automation_key)
      where automation_key is not null and deleted_at is null
  `.execute(database);

  await sql`
    alter table marketing_email_recipients
      drop column if exists id,
      drop column if exists order_id,
      drop column if exists step,
      drop column if exists skip_reason,
      drop column if exists coupon_id
  `.execute(database);
  await sql`
    alter table marketing_emails drop column if exists step
  `.execute(database);
}

/** Whether the table carries `academy_id` (a database of many academies). */
async function hasAcademy(
  database: Kysely<unknown>,
  table: string,
): Promise<boolean> {
  const column = await sql<{ one: number }>`
    select 1 as one from information_schema.columns
    where table_schema = current_schema() and table_name = ${table}
      and column_name = 'academy_id'
  `.execute(database);
  return column.rows.length > 0;
}

/**
 * Runs `work` with `app.academy_id` set to `*` (every academy) for the
 * current transaction, then puts the earlier value back. Kysely runs a
 * migration batch in one transaction, so the setting reaches each statement.
 * Without academies, `work` just runs.
 */
async function acrossAcademies(
  database: Kysely<unknown>,
  perAcademy: boolean,
  work: () => Promise<void>,
): Promise<void> {
  if (!perAcademy) {
    await work();
    return;
  }
  const earlier = await sql<{ value: string | null }>`
    select current_setting('app.academy_id', true) as value
  `.execute(database);
  await sql`select set_config('app.academy_id', '*', true)`.execute(database);
  // A failed statement rolls the transaction back, and the setting with it.
  await work();
  await sql`
    select set_config('app.academy_id', ${earlier.rows[0]?.value ?? ""}, true)
  `.execute(database);
}
