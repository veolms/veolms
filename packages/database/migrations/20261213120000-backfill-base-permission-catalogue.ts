import { sql, type Kysely } from "kysely";

/**
 * The first 50 permission rows were originally created by the development
 * seed. New installations that ran migrations but skipped optional fixture
 * seeding therefore gave the built-in admin role only later permissions.
 * Keep this catalogue snapshot aligned with the original contracts list so
 * migrations alone provide a usable, least-surprise initial admin account.
 */
const basePermissionKeys = [
  "role.read",
  "role.create",
  "role.update",
  "role.delete",
  "role.assign",
  "course.read",
  "course.preview",
  "course.create",
  "course.details.update",
  "course.thumbnail.update",
  "course.pricing.update",
  "course.curriculum.update",
  "course.publish",
  "course.unpublish",
  "course.archive",
  "course.delete",
  "lesson.read",
  "lesson.create",
  "lesson.details.update",
  "lesson.content.update",
  "lesson.video.update",
  "lesson.thumbnail.update",
  "lesson.reorder",
  "lesson.publish",
  "lesson.delete",
  "quiz.read",
  "quiz.create",
  "quiz.settings.update",
  "quiz.questions.manage",
  "quiz.publish",
  "quiz.delete",
  "assignment.read",
  "assignment.create",
  "assignment.update",
  "assignment.publish",
  "assignment.delete",
  "submission.read",
  "submission.grade",
  "submission.grade.override",
  "enrollment.read",
  "enrollment.create",
  "enrollment.cancel",
  "discussion.read",
  "discussion.moderate",
  "analytics.course.read",
  "analytics.revenue.read",
  "certificate.issue",
  "certificate.revoke",
  "billing.read",
  "billing.manage",
] as const;

function permissionId(position: number): string {
  return `00000000-0000-4000-b000-${String(position).padStart(12, "0")}`;
}

export async function up(database: Kysely<unknown>): Promise<void> {
  for (const [index, key] of basePermissionKeys.entries()) {
    await sql`
      insert into permissions (id, permission_key, domain, description)
      values (
        ${permissionId(index + 1)}::uuid,
        ${key},
        ${key.split(".")[0] ?? "general"},
        ${`Permission to perform ${key}`}
      )
      on conflict (permission_key) do update set
        domain = excluded.domain,
        description = excluded.description
    `.execute(database);
  }

  await sql`
    insert into role_permissions (role_id, permission_id, effect)
    select roles.id, permissions.id, 'allow'
    from roles
    cross join permissions
    where roles.name = 'admin'
      and permissions.permission_key in (${sql.join(
        basePermissionKeys.map((key) => sql`${key}`),
      )})
    on conflict (role_id, permission_id) do update set effect = 'allow'
  `.execute(database);
}

/** Keep the shared permission catalogue intact if this repair is rolled back. */
export async function down(_database: Kysely<unknown>): Promise<void> {}
