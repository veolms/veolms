import { sql, type Kysely } from "kysely";

/**
 * The academy's own interest-free EMI: a course paid in 2 or 3 parts, each
 * a normal order.
 *
 * - `course_pricing.emi_parts`: how many EMIs the course is sold in; 0 off.
 * - `emi_plans` / `emi_plan_parts`: the amounts, dates and sections fixed
 *   when EMI 1 is bought, and the order that paid each EMI. A plan counts
 *   once `started_at` is set (EMI 1 paid).
 * - `orders.emi_*`: the plan an order pays for, and which of its EMIs.
 * - `access_grants.source = 'emi'`: a learner who has paid some EMIs;
 *   `section_ids` names what is open. The last EMI makes it a purchase.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_pricing
      add column if not exists emi_parts smallint not null default 3
        constraint course_pricing_emi_parts_valid check (emi_parts in (0, 2, 3))
  `.execute(database);

  await sql`
    create table if not exists emi_plans (
      id uuid primary key,
      user_id uuid not null references users(id),
      course_id uuid not null references courses(id),
      total_amount integer not null check (total_amount > 0),
      currency text not null,
      access_until timestamptz,
      started_at timestamptz,
      created_at timestamptz not null default now()
    )
  `.execute(database);
  await sql`
    create index if not exists emi_plans_user_course
      on emi_plans (user_id, course_id)
  `.execute(database);

  await sql`
    create table if not exists emi_plan_parts (
      plan_id uuid not null references emi_plans(id) on delete cascade,
      number smallint not null check (number between 1 and 3),
      amount integer not null check (amount > 0),
      due_on date not null,
      section_ids uuid[] not null,
      paid_order_id uuid references orders(id),
      reminded_on date,
      primary key (plan_id, number)
    )
  `.execute(database);
  await sql`
    create index if not exists emi_plan_parts_unpaid_due
      on emi_plan_parts (due_on) where paid_order_id is null
  `.execute(database);

  await sql`
    alter table orders
      add column if not exists emi_plan_id uuid references emi_plans(id),
      add column if not exists emi_from smallint,
      add column if not exists emi_to smallint
  `.execute(database);
  await sql`
    alter table orders
      add constraint orders_emi_whole check (
        (emi_plan_id is null) = (emi_from is null)
        and (emi_plan_id is null) = (emi_to is null)
      )
  `.execute(database);
  await sql`
    create index if not exists orders_emi_plan
      on orders (emi_plan_id) where emi_plan_id is not null
  `.execute(database);

  await sql`
    alter table access_grants
      drop constraint if exists access_grants_source_valid,
      add constraint access_grants_source_valid check (source in
        ('purchase', 'bundle_purchase', 'free_grant', 'admin_grant',
         'linked_course', 'emi'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // A learner part way through keeps what they had opened, as an ordinary
  // purchase of the whole course: nobody loses a course they paid towards.
  await sql`
    update access_grants set source = 'purchase' where source = 'emi'
  `.execute(database);
  await sql`
    alter table access_grants
      drop constraint if exists access_grants_source_valid,
      add constraint access_grants_source_valid check (source in
        ('purchase', 'bundle_purchase', 'free_grant', 'admin_grant',
         'linked_course'))
  `.execute(database);
  await sql`
    alter table orders
      drop constraint if exists orders_emi_whole,
      drop column if exists emi_plan_id,
      drop column if exists emi_from,
      drop column if exists emi_to
  `.execute(database);
  await sql`drop table if exists emi_plan_parts`.execute(database);
  await sql`drop table if exists emi_plans`.execute(database);
  await sql`
    alter table course_pricing drop column if exists emi_parts
  `.execute(database);
}
