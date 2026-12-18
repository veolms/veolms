import { sql, type Kysely } from "kysely";

/**
 * Order bump: one optional add-on line at checkout.
 *
 * - `order_bump_offers` is the offer on a course or bundle; its numbered
 *   versions (`order_bump_offer_versions`) hold what the learner is shown
 *   and charged, so a paid order keeps pointing at the exact version.
 * - `order_items` learns a line role: the add-on is a second line, tied to
 *   the primary line it rides on. One bump per order.
 * - `orders.offered_bump_version_id` remembers what the learner was offered.
 * - Adds `order_bump.read` / `order_bump.manage` (ids 95 and 96) for admins,
 *   and the `order_bump` platform switch, off.
 *
 * Every statement can be run again.
 */
const permissions = [
  { key: "order_bump.read", id: "00000000-0000-4000-b000-000000000095" },
  { key: "order_bump.manage", id: "00000000-0000-4000-b000-000000000096" },
] as const;

export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists order_bump_offers (
      id uuid primary key default gen_random_uuid(),
      parent_type text not null check (parent_type in ('course', 'bundle')),
      parent_course_id uuid references courses (id) on delete cascade,
      parent_bundle_id uuid references course_bundles (id) on delete cascade,
      status text not null default 'draft'
        check (status in ('draft', 'published', 'paused', 'archived')),
      current_version_id uuid,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint order_bump_offers_parent_matches check (
        (parent_type = 'course' and parent_course_id is not null and parent_bundle_id is null)
        or (parent_type = 'bundle' and parent_bundle_id is not null and parent_course_id is null)
      )
    )
  `.execute(database);
  await sql`
    create unique index if not exists order_bump_offers_parent_course
      on order_bump_offers (parent_course_id)
      where parent_course_id is not null and status <> 'archived'
  `.execute(database);
  await sql`
    create unique index if not exists order_bump_offers_parent_bundle
      on order_bump_offers (parent_bundle_id)
      where parent_bundle_id is not null and status <> 'archived'
  `.execute(database);

  await sql`
    create table if not exists order_bump_offer_versions (
      id uuid primary key default gen_random_uuid(),
      offer_id uuid not null references order_bump_offers (id) on delete cascade,
      version integer not null,
      bump_type text not null check (bump_type in ('course', 'bundle')),
      bump_course_id uuid references courses (id) on delete restrict,
      bump_bundle_id uuid references course_bundles (id) on delete restrict,
      headline text not null check (char_length(headline) between 1 and 80),
      description text not null default '' check (char_length(description) <= 400),
      image_media_id uuid,
      price_amount integer not null check (price_amount > 0),
      currency text not null,
      intl_price_amount integer check (intl_price_amount > 0),
      intl_currency text,
      starts_at timestamptz,
      ends_at timestamptz,
      published_by uuid,
      published_at timestamptz,
      created_at timestamptz not null default now(),
      constraint order_bump_offer_versions_product_matches check (
        (bump_type = 'course' and bump_course_id is not null and bump_bundle_id is null)
        or (bump_type = 'bundle' and bump_bundle_id is not null and bump_course_id is null)
      ),
      constraint order_bump_offer_versions_intl_pair check (
        (intl_price_amount is null) = (intl_currency is null)
      ),
      constraint order_bump_offer_versions_window check (
        starts_at is null or ends_at is null or ends_at > starts_at
      )
    )
  `.execute(database);
  await sql`
    create unique index if not exists order_bump_offer_versions_number
      on order_bump_offer_versions (offer_id, version)
  `.execute(database);
  await sql`
    create unique index if not exists order_bump_offer_versions_draft
      on order_bump_offer_versions (offer_id)
      where published_at is null
  `.execute(database);

  await sql`
    do $$
    begin
      if not exists (
        select 1 from pg_constraint where conname = 'order_bump_offers_current_version_fkey'
      ) then
        alter table order_bump_offers
          add constraint order_bump_offers_current_version_fkey
          foreign key (current_version_id)
          references order_bump_offer_versions (id) on delete set null;
      end if;
    end $$
  `.execute(database);

  await sql`
    create table if not exists order_bump_audit (
      id uuid primary key default gen_random_uuid(),
      offer_id uuid not null references order_bump_offers (id) on delete cascade,
      version_id uuid,
      actor_user_id uuid,
      action text not null
        check (action in ('create', 'edit', 'publish', 'pause', 'resume', 'archive')),
      created_at timestamptz not null default now()
    )
  `.execute(database);
  await sql`
    create index if not exists order_bump_audit_offer
      on order_bump_audit (offer_id, created_at)
  `.execute(database);

  await sql`
    alter table order_items
      add column if not exists line_role text not null default 'primary',
      add column if not exists parent_item_id uuid
        references order_items (id) on delete cascade,
      add column if not exists bump_offer_version_id uuid
        references order_bump_offer_versions (id) on delete restrict
  `.execute(database);
  await sql`
    alter table order_items drop constraint if exists order_items_line_role_valid
  `.execute(database);
  await sql`
    alter table order_items
      add constraint order_items_line_role_valid
      check (line_role in ('primary', 'bump'))
  `.execute(database);
  await sql`
    alter table order_items drop constraint if exists order_items_bump_link
  `.execute(database);
  await sql`
    alter table order_items
      add constraint order_items_bump_link
      check (
        (line_role = 'bump')
        = (parent_item_id is not null and bump_offer_version_id is not null)
      )
  `.execute(database);
  await sql`
    create unique index if not exists order_items_one_bump
      on order_items (order_id) where line_role = 'bump'
  `.execute(database);
  await sql`
    create index if not exists order_items_bump_version
      on order_items (bump_offer_version_id) where line_role = 'bump'
  `.execute(database);

  await sql`
    alter table orders
      add column if not exists offered_bump_version_id uuid
        references order_bump_offer_versions (id) on delete set null
  `.execute(database);
  await sql`
    create index if not exists orders_offered_bump_version
      on orders (offered_bump_version_id)
      where offered_bump_version_id is not null
  `.execute(database);

  await sql`
    create index if not exists refunds_order_item
      on refunds (order_item_id) where order_item_id is not null
  `.execute(database);

  for (const permission of permissions) {
    await sql`
      insert into permissions (id, permission_key, domain, description)
      values (
        ${permission.id}::uuid,
        ${permission.key},
        'order_bump',
        ${`Permission to perform ${permission.key}`}
      )
      on conflict do nothing
    `.execute(database);
    await sql`
      insert into role_permissions (role_id, permission_id, effect)
      select roles.id, permissions.id, 'allow'
      from roles
      join permissions on permissions.permission_key = ${permission.key}
      where roles.name = 'admin'
      on conflict (role_id, permission_id) do update set effect = 'allow'
    `.execute(database);
  }

  await sql`
    insert into features (feature_key, description, enabled)
    values ('order_bump', 'Order bump at checkout', false)
    on conflict (feature_key) do nothing
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`delete from features where feature_key = 'order_bump'`.execute(
    database,
  );
  for (const permission of permissions) {
    await sql`
      delete from role_permissions
      where permission_id in (
        select id from permissions where permission_key = ${permission.key}
      )
    `.execute(database);
    await sql`
      delete from permissions where permission_key = ${permission.key}
    `.execute(database);
  }

  await sql`drop index if exists refunds_order_item`.execute(database);
  await sql`drop index if exists orders_offered_bump_version`.execute(database);
  await sql`
    alter table orders drop column if exists offered_bump_version_id
  `.execute(database);
  await sql`drop index if exists order_items_bump_version`.execute(database);
  await sql`drop index if exists order_items_one_bump`.execute(database);
  await sql`
    alter table order_items
      drop constraint if exists order_items_bump_link,
      drop constraint if exists order_items_line_role_valid,
      drop column if exists bump_offer_version_id,
      drop column if exists parent_item_id,
      drop column if exists line_role
  `.execute(database);
  await sql`drop table if exists order_bump_audit`.execute(database);
  await sql`
    alter table order_bump_offers
      drop constraint if exists order_bump_offers_current_version_fkey
  `.execute(database);
  await sql`drop table if exists order_bump_offer_versions`.execute(database);
  await sql`drop table if exists order_bump_offers`.execute(database);
}
