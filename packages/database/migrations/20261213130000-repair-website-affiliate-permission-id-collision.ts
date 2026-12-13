import { sql, type Kysely } from "kysely";

/**
 * Website Builder and Affiliate migrations were authored in parallel and
 * both initially claimed permission IDs 89–91. Repair whichever branch won:
 * Website permissions belong at 89–91; Affiliate permissions belong at 92–94.
 */
const websitePermissions = [
  {
    key: "website.read",
    position: 89,
    grantedWith: ["platform.settings.read", "platform.settings.update"],
  },
  {
    key: "website.update",
    position: 90,
    grantedWith: ["platform.settings.update"],
  },
  {
    key: "website.publish",
    position: 91,
    grantedWith: ["platform.settings.update"],
  },
] as const;

const affiliatePermissions = [
  { key: "affiliate.read", position: 92 },
  { key: "affiliate.manage", position: 93 },
  { key: "affiliate.payout", position: 94 },
] as const;

function permissionId(position: number): string {
  return `00000000-0000-4000-b000-${String(position).padStart(12, "0")}`;
}

export async function up(database: Kysely<unknown>): Promise<void> {
  const affiliateKeys = affiliatePermissions.map((permission) => permission.key);

  // Preserve any explicit role grants before changing a permission's primary
  // key. The original migrations granted only Admin, but keep custom roles
  // intact if an academy has since configured one.
  await sql`
    create temporary table migration_affiliate_permission_grants
    on commit drop as
    select role_permissions.role_id, permissions.permission_key,
      role_permissions.effect
    from role_permissions
    join permissions on permissions.id = role_permissions.permission_id
    where permissions.permission_key in (${sql.join(
      affiliateKeys.map((key) => sql`${key}`),
    )})
  `.execute(database);

  await sql`
    delete from role_permissions
    where permission_id in (
      select id from permissions
      where permission_key in (${sql.join(
        affiliateKeys.map((key) => sql`${key}`),
      )})
    )
  `.execute(database);

  for (const permission of affiliatePermissions) {
    await sql`
      update permissions
      set id = ${permissionId(permission.position)}::uuid
      where permission_key = ${permission.key}
    `.execute(database);
  }

  for (const permission of [...websitePermissions, ...affiliatePermissions]) {
    await sql`
      insert into permissions (id, permission_key, domain, description)
      values (
        ${permissionId(permission.position)}::uuid,
        ${permission.key},
        ${permission.key.split(".")[0] ?? "general"},
        ${`Permission to perform ${permission.key}`}
      )
      on conflict (permission_key) do update set
        domain = excluded.domain,
        description = excluded.description
    `.execute(database);
  }

  await sql`
    insert into role_permissions (role_id, permission_id, effect)
    select saved.role_id, permissions.id, saved.effect
    from migration_affiliate_permission_grants saved
    join permissions on permissions.permission_key = saved.permission_key
    on conflict (role_id, permission_id) do update set effect = excluded.effect
  `.execute(database);

  await sql`
    insert into role_permissions (role_id, permission_id, effect)
    select roles.id, permissions.id, 'allow'
    from roles
    cross join permissions
    where roles.name = 'admin'
      and permissions.permission_key in (${sql.join(
        affiliateKeys.map((key) => sql`${key}`),
      )})
    on conflict (role_id, permission_id) do update set effect = 'allow'
  `.execute(database);

  for (const permission of websitePermissions) {
    await sql`
      insert into role_permissions (role_id, permission_id, effect)
      select distinct granted.role_id, website.id, 'allow'
      from role_permissions granted
      join permissions settings on settings.id = granted.permission_id
      join permissions website on website.permission_key = ${permission.key}
      where settings.permission_key in (${sql.join(
        permission.grantedWith.map((key) => sql`${key}`),
      )})
        and granted.effect = 'allow'
      on conflict (role_id, permission_id) do update set effect = 'allow'
    `.execute(database);
  }
}

/** Keep the shared permission catalogue and role grants if rolled back. */
export async function down(_database: Kysely<unknown>): Promise<void> {}
