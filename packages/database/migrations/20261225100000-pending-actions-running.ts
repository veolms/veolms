import { sql, type Kysely } from "kysely";

/**
 * VeoAI P3 (chat-first design 5.2, 5.3): a confirmed request is `running`
 * before its work starts, so two clicks cannot run it twice, and `undone`
 * once the person took a delete back.
 */
const states = (list: string) =>
  sql.raw(`
  alter table pending_actions
    drop constraint if exists pending_actions_state_check,
    add constraint pending_actions_state_check check (state in (${list}))
`);

export async function up(database: Kysely<unknown>): Promise<void> {
  await states(
    "'waiting', 'running', 'done', 'cancelled', 'expired', 'failed', 'undone'",
  ).execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    update pending_actions set state = case state
      when 'running' then 'failed' else 'done' end
    where state in ('running', 'undone')
  `.execute(database);
  await states("'waiting', 'done', 'cancelled', 'expired', 'failed'").execute(
    database,
  );
}
