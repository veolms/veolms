import { sql, type Kysely } from "kysely";

/**
 * What AI cost in each month (UTC), kept as calls are written, so checking
 * the monthly budget before a call reads one row instead of adding up every
 * call of the month. A trigger keeps it, whichever server or script writes.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists ai_usage_monthly (
      month date primary key,
      cost_usd numeric(20, 6) not null default 0,
      updated_at timestamptz not null default now()
    )
  `.execute(database);
  // No call slips in between the count and the trigger.
  await sql`lock table ai_usage in share row exclusive mode`.execute(database);
  await sql`
    insert into ai_usage_monthly (month, cost_usd)
    select date_trunc('month', created_at at time zone 'UTC')::date,
      sum(cost_usd)
    from ai_usage
    group by 1
    on conflict (month) do update set cost_usd = excluded.cost_usd
  `.execute(database);
  await sql`
    create or replace function ai_usage_track_month()
    returns trigger
    language plpgsql
    as $fn$
    begin
      if tg_op <> 'INSERT' and old.cost_usd <> 0 then
        update ai_usage_monthly
          set cost_usd = cost_usd - old.cost_usd, updated_at = now()
          where month = date_trunc('month', old.created_at at time zone 'UTC')::date;
      end if;
      if tg_op <> 'DELETE' and new.cost_usd <> 0 then
        insert into ai_usage_monthly (month, cost_usd)
        values (
          date_trunc('month', new.created_at at time zone 'UTC')::date,
          new.cost_usd
        )
        on conflict (month) do update
          set cost_usd = ai_usage_monthly.cost_usd + excluded.cost_usd,
              updated_at = now();
      end if;
      return null;
    end;
    $fn$
  `.execute(database);
  await sql`drop trigger if exists ai_usage_month on ai_usage`.execute(
    database,
  );
  await sql`
    create trigger ai_usage_month
      after insert or delete or update of cost_usd, created_at on ai_usage
      for each row execute function ai_usage_track_month()
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists ai_usage_month on ai_usage`.execute(
    database,
  );
  await sql`drop function if exists ai_usage_track_month()`.execute(database);
  await sql`drop table if exists ai_usage_monthly`.execute(database);
}
