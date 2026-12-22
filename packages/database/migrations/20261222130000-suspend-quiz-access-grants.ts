import { sql, type Kysely } from "kysely";

/** A quiz pass can be held (`suspended`) while its refund waits at the gateway. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_quiz_access_grants
      drop constraint course_quiz_access_grants_status_valid,
      add constraint course_quiz_access_grants_status_valid
        check (status in ('active', 'revoked', 'expired', 'suspended'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    update course_quiz_access_grants set status = 'revoked'
    where status = 'suspended'
  `.execute(database);
  await sql`
    alter table course_quiz_access_grants
      drop constraint course_quiz_access_grants_status_valid,
      add constraint course_quiz_access_grants_status_valid
        check (status in ('active', 'revoked', 'expired'))
  `.execute(database);
}
