import { sql, type Kysely } from "kysely";

/**
 * VeoAI P1 (chat-first design 6.5): the tool-call audit gains the door and
 * action, the connection, the confirm kind, the `limited` outcome and the ids
 * a call touched. Rows become append only: a call's row is written before it
 * runs and finished once (outcome, touched ids, finished_at); after that, and
 * for deletes, the database refuses.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table veo_ai_tool_calls
      add column if not exists door text,
      add column if not exists action text,
      add column if not exists connection_id uuid,
      add column if not exists touched_ids uuid[] not null default '{}',
      add column if not exists finished_at timestamptz
  `.execute(database);
  await sql`
    update veo_ai_tool_calls set
      door = case tool
        when 'check_quiz' then 'check_draft'
        when 'save_quiz_draft' then 'save_draft'
        else tool end,
      action = case when tool in ('check_quiz', 'save_quiz_draft') then 'quiz' end,
      touched_ids = case when course_id is null then '{}' else array[course_id] end,
      finished_at = created_at
    where door is null
  `.execute(database);
  await sql`alter table veo_ai_tool_calls alter column door set not null`.execute(
    database,
  );
  await sql`
    alter table veo_ai_tool_calls
      drop constraint if exists veo_ai_tool_calls_kind_check,
      drop constraint if exists veo_ai_tool_calls_outcome_check,
      add constraint veo_ai_tool_calls_kind_check
        check (kind in ('read', 'change', 'confirm')),
      add constraint veo_ai_tool_calls_outcome_check
        check (outcome in ('ok', 'refused', 'failed', 'limited'))
  `.execute(database);

  await sql`
    create or replace function veo_ai_tool_calls_append_only() returns trigger
    language plpgsql as $$
    begin
      if tg_op = 'DELETE' then
        raise exception 'veo_ai_tool_calls is append only';
      end if;
      if old.finished_at is not null
        or (new.id, new.user_id, new.tool, new.door, new.action, new.kind,
            new.course_id, new.connection_id, new.via, new.created_at)
          is distinct from
           (old.id, old.user_id, old.tool, old.door, old.action, old.kind,
            old.course_id, old.connection_id, old.via, old.created_at)
      then
        raise exception 'veo_ai_tool_calls is append only';
      end if;
      return new;
    end;
    $$
  `.execute(database);
  await sql`drop trigger if exists veo_ai_tool_calls_append_only on veo_ai_tool_calls`.execute(
    database,
  );
  await sql`
    create trigger veo_ai_tool_calls_append_only
      before update or delete on veo_ai_tool_calls
      for each row execute function veo_ai_tool_calls_append_only()
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists veo_ai_tool_calls_append_only on veo_ai_tool_calls`.execute(
    database,
  );
  await sql`drop function if exists veo_ai_tool_calls_append_only()`.execute(
    database,
  );
  await sql`delete from veo_ai_tool_calls where kind = 'confirm' or outcome = 'limited'`.execute(
    database,
  );
  await sql`
    alter table veo_ai_tool_calls
      drop constraint if exists veo_ai_tool_calls_kind_check,
      drop constraint if exists veo_ai_tool_calls_outcome_check,
      add constraint veo_ai_tool_calls_kind_check check (kind in ('read', 'change')),
      add constraint veo_ai_tool_calls_outcome_check
        check (outcome in ('ok', 'refused', 'failed')),
      drop column if exists door,
      drop column if exists action,
      drop column if exists connection_id,
      drop column if exists touched_ids,
      drop column if exists finished_at
  `.execute(database);
}
