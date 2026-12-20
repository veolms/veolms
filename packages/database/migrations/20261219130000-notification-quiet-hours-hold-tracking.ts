import { sql, type Kysely } from "kysely";

/**
 * Forward migration for installations that already applied the original
 * quiet-hours migration before it gained quiet-hours hold tracking. It adds
 * the hold-tracking columns and installs (or replaces) both defer triggers so
 * legacy workers cannot claim held deliveries.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  // Digest email deliveries live in the existing email queue; a delivery is
  // either for one notification (original) or for one digest.
  await sql`
    alter table notification_deliveries
      add column if not exists digest_id uuid
        references notification_digests (id) on delete cascade,
      add column if not exists replaced_by_digest_id uuid
        references notification_digests (id) on delete set null,
      add column if not exists quiet_hours_prior_next_attempt_at timestamptz,
      alter column notification_id drop not null
  `.execute(database);
  await sql`
    alter table push_deliveries
      add column if not exists replaced_by_digest_id uuid
        references notification_digests (id) on delete set null,
      add column if not exists quiet_hours_prior_next_attempt_at timestamptz
  `.execute(database);
  await sql`
    alter table notification_deliveries
      drop constraint if exists notification_deliveries_target_valid
  `.execute(database);
  await sql`
    alter table notification_deliveries
      add constraint notification_deliveries_target_valid
      check ((notification_id is not null) <> (digest_id is not null)) not valid
  `.execute(database);
  await sql`
    create unique index if not exists notification_deliveries_digest_channel_unique
      on notification_deliveries (digest_id, channel)
      where digest_id is not null
  `.execute(database);

  // Digest pushes share the push queue as their own source: phones receive
  // them, browsers keep receiving chat pushes only, and quiet hours never
  // suppress a digest that has already been built.
  await sql`
    alter table push_deliveries
      drop constraint if exists push_deliveries_source_valid
  `.execute(database);
  await sql`
    alter table push_deliveries
      add constraint push_deliveries_source_valid
      check (source in ('notification', 'chat', 'digest')) not valid
  `.execute(database);

  // Defer held original deliveries in the database too, so a worker running
  // the previous version cannot claim and send them while a quiet window is
  // open. The previous claim query honors `next_attempt_at`; moving it to the
  // window end keeps them out of its reach until the head finalizer skips or
  // releases them.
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
  // Defer deliveries that are already held when this migration is applied, so
  // a legacy worker cannot claim them while a quiet window is open.
  await sql`
    update notification_deliveries d
    set quiet_hours_prior_next_attempt_at =
          coalesce(d.quiet_hours_prior_next_attempt_at, d.next_attempt_at),
        next_attempt_at = greatest(d.next_attempt_at, o.scheduled_end_at),
        updated_at = now()
    from notifications n
    join notification_quiet_hours_occurrences o
      on o.user_id = n.recipient_user_id
     and o.status = 'open'
    where d.notification_id = n.id
      and d.channel = 'email'
      and d.digest_id is null
      and d.status = 'pending'
      and n.created_at >= o.scheduled_start_at
      and n.created_at < o.scheduled_end_at
      and not exists (
        select 1
        from notification_quiet_hours_overrides ov
        where ov.user_id = n.recipient_user_id
          and ov.starts_at <= n.created_at
          and n.created_at < coalesce(ov.ended_at, ov.expires_at)
      )
  `.execute(database);
  await sql`
    update push_deliveries p
    set quiet_hours_prior_next_attempt_at =
          coalesce(p.quiet_hours_prior_next_attempt_at, p.next_attempt_at),
        next_attempt_at = greatest(p.next_attempt_at, o.scheduled_end_at),
        updated_at = now()
    from notifications n
    join notification_quiet_hours_occurrences o
      on o.user_id = n.recipient_user_id
     and o.status = 'open'
    where p.notification_id = n.id
      and p.source = 'notification'
      and p.status = 'pending'
      and n.created_at >= o.scheduled_start_at
      and n.created_at < o.scheduled_end_at
      and not exists (
        select 1
        from notification_quiet_hours_overrides ov
        where ov.user_id = n.recipient_user_id
          and ov.starts_at <= n.created_at
          and n.created_at < coalesce(ov.ended_at, ov.expires_at)
      )
  `.execute(database);

  await sql`
    drop trigger if exists notification_deliveries_defer_quiet_hours
      on notification_deliveries
  `.execute(database);
  await sql`
    create trigger notification_deliveries_defer_quiet_hours
      before insert or update on notification_deliveries
      for each row
      execute function notification_deliveries_defer_quiet_hours()
  `.execute(database);

  await sql`
    create or replace function push_deliveries_defer_quiet_hours()
    returns trigger
    language plpgsql
    as $$
    declare
      held_until timestamptz;
    begin
      if NEW.source <> 'notification'
        or NEW.notification_id is null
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
  await sql`
    drop trigger if exists push_deliveries_defer_quiet_hours
      on push_deliveries
  `.execute(database);
  await sql`
    create trigger push_deliveries_defer_quiet_hours
      before insert or update on push_deliveries
      for each row
      execute function push_deliveries_defer_quiet_hours()
  `.execute(database);
}

export async function down(_database: Kysely<unknown>): Promise<void> {
  // The predecessor quiet-hours migration (20261218100000) installs the same
  // defer triggers and owns the hold-tracking columns, so a one-step rollback
  // of this compatibility migration must leave them in place: dropping them
  // would remove the database-level defer guard while the quiet-hours tables
  // and open occurrences remain. The predecessor's own `down` removes the
  // triggers when that migration is rolled back too.
}
