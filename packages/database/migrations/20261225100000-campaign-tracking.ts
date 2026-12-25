import { sql, type Kysely } from "kysely";

/**
 * Where visitors and orders come from. Design: docs/campaign-tracking.md.
 *
 * `site_visits`: a page opened from outside the site, with the link, message
 * or UTM tags that led to it. `visitor_id` is the random id in the visitor's
 * cookie; `user_id` is set once they are signed in. No address or browser is
 * kept.
 *
 * `order_sources`: the one visit an order is credited to, copied when the
 * order is made and never changed.
 *
 * `short_links` gains what a campaign link carries: who it is for, a coupon
 * that applies by itself, and the message shown when it is opened.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table short_links
      add column if not exists name text,
      add column if not exists channel text,
      add column if not exists utm_source text,
      add column if not exists utm_medium text,
      add column if not exists utm_campaign text,
      add column if not exists utm_content text,
      add column if not exists coupon_id uuid
        constraint short_links_coupon_id_fkey references coupons (id) on delete set null,
      add column if not exists celebration text
        constraint short_links_celebration_check
        check (celebration in ('poppers', 'ribbons', 'sparkles', 'none')),
      add column if not exists offer_title text,
      add column if not exists offer_message text
  `.execute(database);
  await sql`
    create index if not exists short_links_coupon_id_idx
      on short_links (coupon_id) where coupon_id is not null
  `.execute(database);

  await sql`
    create table if not exists site_visits (
      id uuid primary key default gen_random_uuid(),
      visitor_id uuid not null,
      user_id uuid references users (id) on delete set null,
      channel text not null,
      utm_source text,
      utm_medium text,
      utm_campaign text,
      utm_content text,
      utm_term text,
      referrer_host text,
      landing_path text not null,
      short_link_id uuid references short_links (id) on delete set null,
      whatsapp_template_id uuid references whatsapp_templates (id) on delete set null,
      whatsapp_campaign_id uuid references whatsapp_campaigns (id) on delete set null,
      marketing_email_id uuid references marketing_emails (id) on delete set null,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists site_visits_visitor_idx
      on site_visits (visitor_id, created_at desc)
  `.execute(database);
  await sql`
    create index if not exists site_visits_user_idx
      on site_visits (user_id, created_at desc) where user_id is not null
  `.execute(database);
  await sql`
    create index if not exists site_visits_created_idx
      on site_visits (created_at)
  `.execute(database);
  await sql`
    create index if not exists site_visits_link_idx
      on site_visits (short_link_id, visitor_id) where short_link_id is not null
  `.execute(database);

  await sql`
    create table if not exists order_sources (
      order_id uuid primary key references orders (id) on delete cascade,
      channel text not null,
      utm_source text,
      utm_medium text,
      utm_campaign text,
      utm_content text,
      -- No foreign key: a deleted link keeps the credit of its orders.
      short_link_id uuid,
      short_link_label text,
      whatsapp_template_id uuid references whatsapp_templates (id) on delete set null,
      whatsapp_campaign_id uuid references whatsapp_campaigns (id) on delete set null,
      marketing_email_id uuid references marketing_emails (id) on delete set null,
      visited_at timestamptz,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists order_sources_link_idx
      on order_sources (short_link_id) where short_link_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists order_sources`.execute(database);
  await sql`drop table if exists site_visits`.execute(database);
  await sql`
    alter table short_links
      drop column if exists name,
      drop column if exists channel,
      drop column if exists utm_source,
      drop column if exists utm_medium,
      drop column if exists utm_campaign,
      drop column if exists utm_content,
      drop column if exists coupon_id,
      drop column if exists celebration,
      drop column if exists offer_title,
      drop column if exists offer_message
  `.execute(database);
}
