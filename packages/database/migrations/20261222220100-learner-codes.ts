import { sql, type Kysely } from "kysely";

/**
 * VeoAI P1 (chat-first design 6.2): learner codes. A connected AI app sees
 * `L-K7QF2M` instead of a learner's name. A code is made the first time a
 * staff person meets a learner, and kept: the same pair always gets the same
 * code, two staff people see different codes for one learner. No foreign
 * keys, as in the audit tables: a code outlives the accounts it joins.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists learner_codes (
      staff_id uuid not null,
      learner_id uuid not null,
      code text not null,
      created_at timestamptz not null default current_timestamp,
      primary key (staff_id, learner_id),
      unique (staff_id, code)
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists learner_codes`.execute(database);
}
