import { sql, type Kysely } from "kysely";

import { up as restorePreviousHolds } from "./20261219130000-notification-quiet-hours-hold-tracking.ts";

/**
 * Quiet hours are silent except for danger: chat message pushes are held
 * too, and a notification marked `breaks_quiet_hours` (security, account
 * suspended) is never held. Both defer triggers follow the same two rules
 * as the claims in the API.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table notifications
      add column if not exists breaks_quiet_hours boolean not null default false
  `.execute(database);
  // The worker looks for chat pushes whose quiet hours are over each cycle.
  await sql`
    create index if not exists idx_push_deliveries_chat_held
      on push_deliveries (user_id)
      where source = 'chat'
        and status = 'pending'
        and quiet_hours_prior_next_attempt_at is not null
  `.execute(database);
  await sql`
    create or replace function notification_deliveries_defer_quiet_hours()
    returns trigger
    language plpgsql
    as $$
    declare
      held_until timestamptz;
    begin
      if NEW.notification_id is null
        or NEW.digest_id is not null
        or NEW.channel <> 'email'
      then
        return NEW;
      end if;

      select o.scheduled_end_at
      into held_until
      from notifications n
      join notification_quiet_hours_occurrences o
        on o.user_id = n.recipient_user_id
       and o.status = 'open'
      where n.id = NEW.notification_id
        and not n.breaks_quiet_hours
        and n.created_at >= o.scheduled_start_at
        and n.created_at < o.scheduled_end_at
        and not exists (
          select 1
          from notification_quiet_hours_overrides ov
          where ov.user_id = n.recipient_user_id
            and ov.starts_at <= n.created_at
            and n.created_at < coalesce(ov.ended_at, ov.expires_at)
        )
      order by o.scheduled_end_at desc
      limit 1
      for share of o;

      if held_until is null then
        return NEW;
      end if;

      -- An older worker claiming a held delivery during quiet hours would
      -- send its preselected rows; fence the claim before it can return.
      if TG_OP = 'UPDATE'
        and NEW.status = 'processing'
        and NEW.locked_until is not null
        and NEW.locked_until > current_timestamp
        and NEW.attempt_count > OLD.attempt_count
      then
        raise exception 'Notification delivery % is held by quiet hours', NEW.id
          using errcode = 'check_violation';
      end if;

      if NEW.status = 'pending'
        or (
          NEW.status = 'processing'
          and (NEW.locked_until is null or NEW.locked_until < current_timestamp)
        )
      then
        if NEW.quiet_hours_prior_next_attempt_at is null then
          NEW.quiet_hours_prior_next_attempt_at := NEW.next_attempt_at;
        end if;
        NEW.next_attempt_at := greatest(NEW.next_attempt_at, held_until);
        if NEW.status = 'processing' then
          NEW.status := 'pending';
          NEW.locked_until := null;
        end if;
      end if;
      return NEW;
    end;
    $$;
  `.execute(database);
  await sql`
    create or replace function push_deliveries_defer_quiet_hours()
    returns trigger
    language plpgsql
    as $$
    declare
      held_until timestamptz;
      sent_at timestamptz;
    begin
      if NEW.source = 'notification' then
        select n.created_at
        into sent_at
        from notifications n
        where n.id = NEW.notification_id
          and not n.breaks_quiet_hours;
      elsif NEW.source = 'chat' and NEW.payload->>'kind' = 'chat_message' then
        sent_at := NEW.created_at;
      end if;
      if sent_at is null then
        return NEW;
      end if;

      select o.scheduled_end_at
      into held_until
      from notification_quiet_hours_occurrences o
      where o.user_id = NEW.user_id
        and o.status = 'open'
        and sent_at >= o.scheduled_start_at
        and sent_at < o.scheduled_end_at
        and not exists (
          select 1
          from notification_quiet_hours_overrides ov
          where ov.user_id = NEW.user_id
            and ov.starts_at <= sent_at
            and sent_at < coalesce(ov.ended_at, ov.expires_at)
        )
      order by o.scheduled_end_at desc
      limit 1
      for share of o;

      if held_until is null then
        return NEW;
      end if;

      -- An older worker claiming a held delivery during quiet hours would
      -- send its preselected rows; fence the claim before it can return.
      if TG_OP = 'UPDATE'
        and NEW.status = 'processing'
        and NEW.locked_until is not null
        and NEW.locked_until > current_timestamp
        and NEW.attempt_count > OLD.attempt_count
      then
        raise exception 'Push delivery % is held by quiet hours', NEW.id
          using errcode = 'check_violation';
      end if;

      if NEW.status = 'pending'
        or (
          NEW.status = 'processing'
          and (NEW.locked_until is null or NEW.locked_until < current_timestamp)
        )
      then
        if NEW.quiet_hours_prior_next_attempt_at is null then
          NEW.quiet_hours_prior_next_attempt_at := NEW.next_attempt_at;
        end if;
        NEW.next_attempt_at := greatest(NEW.next_attempt_at, held_until);
        if NEW.status = 'processing' then
          NEW.status := 'pending';
          NEW.locked_until := null;
        end if;
      end if;
      return NEW;
    end;
    $$;
  `.execute(database);
  // Chat pushes already waiting in an open window are held as well: touching
  // them runs the trigger above.
  await sql`
    update push_deliveries
    set updated_at = now()
    where source = 'chat'
      and (
        status = 'pending'
        or (status = 'processing' and locked_until < now())
      )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await restorePreviousHolds(database);
  // The previous version cannot sort out held chat pushes (read, deleted, no
  // longer allowed), so they are dropped; the messages stay in the chat.
  await sql`
    update push_deliveries
    set status = 'skipped',
        last_error = 'Held through quiet hours when they were rolled back',
        next_attempt_at = quiet_hours_prior_next_attempt_at,
        quiet_hours_prior_next_attempt_at = null
    where source = 'chat'
      and status = 'pending'
      and quiet_hours_prior_next_attempt_at is not null
  `.execute(database);
  await sql`drop index if exists idx_push_deliveries_chat_held`.execute(
    database,
  );
  await sql`
    alter table notifications drop column if exists breaks_quiet_hours
  `.execute(database);
}
