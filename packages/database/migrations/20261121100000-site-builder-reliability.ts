import { sql, type Kysely } from "kysely";

/**
 * Website builder, phase 1 (Website Builder PRD, section 24.1).
 *
 * - `site_pages.draft_revision`: one more on every draft save. A save names
 *   the revision it started from and is refused when the draft moved on,
 *   which replaces comparing `draft_updated_at` to the millisecond.
 * - `sites.previous_look` and `sites.look_applied_at`: the look before the
 *   last change, so a theme change can be undone for a while.
 * - Permissions `website.read`, `website.update` and `website.publish`
 *   (ids 89 to 91, after `marketing.manage`, 88: ids follow their place in
 *   the contracts list). Every role that may read or change platform
 *   settings today gets the matching ones, so nobody loses access.
 */
const websitePermissions = [
  {
    key: "website.read",
    id: "00000000-0000-4000-b000-000000000089",
    grantedWith: ["platform.settings.read", "platform.settings.update"],
  },
  {
    key: "website.update",
    id: "00000000-0000-4000-b000-000000000090",
    grantedWith: ["platform.settings.update"],
  },
  {
    key: "website.publish",
    id: "00000000-0000-4000-b000-000000000091",
    grantedWith: ["platform.settings.update"],
  },
] as const;

export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table site_pages
      add column if not exists draft_revision integer not null default 1
        check (draft_revision > 0)
  `.execute(database);

  await sql`
    alter table sites
      add column if not exists previous_look jsonb,
      add column if not exists look_applied_at timestamptz
  `.execute(database);

  for (const permission of websitePermissions) {
    await sql`
      insert into permissions (id, permission_key, domain, description)
      values (
        ${permission.id}::uuid,
        ${permission.key},
        'website',
        ${`Permission to perform ${permission.key}`}
      )
      on conflict do nothing
    `.execute(database);
    await sql`
      insert into role_permissions (role_id, permission_id, effect)
      select distinct role_permissions.role_id, website.id, 'allow'
      from role_permissions
      join permissions granted on granted.id = role_permissions.permission_id
      join permissions website on website.permission_key = ${permission.key}
      where granted.permission_key in (${sql.join(
        permission.grantedWith.map((key) => sql`${key}`),
      )})
        and role_permissions.effect = 'allow'
      on conflict (role_id, permission_id) do nothing
    `.execute(database);
  }
}

export async function down(database: Kysely<unknown>): Promise<void> {
  for (const permission of websitePermissions) {
    await sql`
      delete from permissions where permission_key = ${permission.key}
    `.execute(database);
  }
  await sql`
    alter table sites
      drop column if exists look_applied_at,
      drop column if exists previous_look
  `.execute(database);
  await sql`
    alter table site_pages drop column if exists draft_revision
  `.execute(database);
}
