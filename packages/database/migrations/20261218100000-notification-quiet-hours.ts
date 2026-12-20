import { sql, type Kysely } from "kysely";

/**
 * Recurring daily notification quiet hours and digest delivery.
 *
 * A student configures one daily schedule (IANA timezone, start/end wall
 * times, enabled). The worker turns each quiet period into a durable
 * occurrence; external delivery (email and app push, never chat pushes or
 * in-app items) is held at claim time while an occurrence is open, and
 * consolidated into at most one digest per occurrence and channel when it
 * ends. Temporary overrides (skip today, or skip for a while) stop
 * suppression without touching the saved schedule.
 *
 * Four separate concepts:
 *
 * 1. `notification_quiet_hours_schedules` — the recurring configuration,
 *    one row per user (updating never creates a second row).
 * 2. `notification_quiet_hours_overrides` — temporary overrides: "today"
 *    (covers the user's local calendar day) or "duration" (absolute
 *    `expires_at`). Expired rows stay a short while, then are cleaned up.
 * 3. `notification_quiet_hours_occurrences` — one durable lifecycle row per
 *    quiet window (`open` while suppressing, `digested` once finalized).
 *    An overnight window is a single occurrence spanning two local days; a
 *    DST transition shifts the end instant without creating another row.
 *    The partial unique (user_id, local_date) guarantees a window opens
 *    once per local day, and a `today` override never re-opens tonight's
 *    window.
 * 4. `notification_digests` — per occurrence and channel, with its own
 *    delivery queue entry (see below). Original notifications and their
 *    in-app delivery are never changed.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  // 1. The recurring schedule: one row per user, upserted, never duplicated.
  await sql`
    create table if not exists notification_quiet_hours_schedules (
      user_id uuid primary key references users (id) on delete cascade,
      timezone text not null,
      start_time time not null,
      end_time time not null,
      enabled boolean not null default true,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  // 2. Temporary overrides. A "today" override covers one local calendar
  // day (at most one per user and day); a "duration" override is a single
  // row whose expiry is extended in place, never stacked.
  await sql`
    create table if not exists notification_quiet_hours_overrides (
      id uuid primary key,
      user_id uuid not null references users (id) on delete cascade,
      kind text not null,
      local_date date,
      starts_at timestamptz not null,
      expires_at timestamptz not null,
      ended_at timestamptz,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      constraint notification_quiet_hours_overrides_kind_valid
        check (kind in ('today', 'duration')),
      constraint notification_quiet_hours_overrides_local_date_only_today
        check ((kind = 'today') = (local_date is not null)),
      constraint notification_quiet_hours_overrides_expiry_after_start
        check (expires_at > starts_at),
      constraint notification_quiet_hours_overrides_end_after_start
        check (ended_at is null or ended_at >= starts_at)
    )
  `.execute(database);
  // One active "skip today" per user and local day: tapping it again keeps
  // the existing live row (idempotent), and it can never cover two days at
  // once. A cancelled row keeps its interval for delivery but no longer
  // blocks a fresh override on the same day.
  await sql`
    create unique index if not exists notification_quiet_hours_today_unique
      on notification_quiet_hours_overrides (user_id, local_date)
      where kind = 'today' and ended_at is null
  `.execute(database);
  // Claim-time lookups and the worker's expiry scan.
  await sql`
    create index if not exists idx_notification_quiet_hours_overrides_user
      on notification_quiet_hours_overrides (user_id, expires_at)
  `.execute(database);

  // 3. One occurrence per quiet window. `scheduled_start_at` and
  // `scheduled_end_at` are absolute instants computed in the user's
  // timezone, so an overnight window is one occurrence across two local
  // days and DST shifts the end without creating another row. A window is
  // `open` while suppressing; finalization (digest + held-original skips)
  // moves it to `digested` in the same transaction, freeing the local-day
  // slot for the next window.
  await sql`
    create table if not exists notification_quiet_hours_occurrences (
      id uuid primary key,
      user_id uuid not null references users (id) on delete cascade,
      local_date date not null,
      scheduled_start_at timestamptz not null,
      scheduled_end_at timestamptz not null,
      status text not null default 'open',
      ended_at timestamptz,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      constraint notification_quiet_hours_occurrences_status_valid
        check (status in ('open', 'digested')),
      constraint notification_quiet_hours_occurrences_end_after_start
        check (scheduled_end_at > scheduled_start_at),
      constraint notification_quiet_hours_occurrences_ended_with_status
        check ((status = 'open') = (ended_at is null))
    )
  `.execute(database);
  // At most one open window per user: two workers can race to open tonight's
  // window, and only one may win; a prior day's overdue window also blocks
  // opening the next one until it is finalized. A finished window frees the
  // slot for the next window.
  await sql`
    create unique index if not exists notification_quiet_hours_occurrence_slot_unique
      on notification_quiet_hours_occurrences (user_id)
      where status = 'open'
  `.execute(database);
  // The worker's open-window scan and its due-window finalization scan.
  await sql`
    create index if not exists idx_notification_quiet_hours_occurrences_due
      on notification_quiet_hours_occurrences (scheduled_end_at)
      where status = 'open'
  `.execute(database);
  await sql`
    create index if not exists idx_notification_quiet_hours_occurrences_user_open
      on notification_quiet_hours_occurrences (user_id)
      where status = 'open'
  `.execute(database);

  // 4. Digests per occurrence and channel. `notification_count >= 1`
  // guarantees a digest is never empty.
  await sql`
    create table if not exists notification_digests (
      id uuid primary key,
      occurrence_id uuid not null
        references notification_quiet_hours_occurrences (id) on delete cascade,
      channel text not null,
      notification_count integer not null,
      lane text not null default 'transactional',
      destination text,
      payload jsonb not null,
      created_at timestamptz not null default current_timestamp,
      constraint notification_digests_channel_valid
        check (channel in ('email', 'push')),
      constraint notification_digests_lane_valid
        check (lane in ('transactional', 'bulk')),
      constraint notification_digests_count_valid
        check (notification_count >= 1),
      constraint notification_digests_occurrence_channel_unique
        unique (occurrence_id, channel)
    )
  `.execute(database);
  await sql`
    create index if not exists idx_notification_digests_channel_created
      on notification_digests (channel, created_at)
  `.execute(database);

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
      add column if not exists quiet_hours_prior_next_attempt_at timestamptz,
      add column if not exists replaced_by_digest_id uuid
        references notification_digests (id) on delete set null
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

  // Defer deliveries that are already held when this migration is applied, so
  // a legacy worker cannot claim them while a quiet window is open. Existing
  // retry deadlines are preserved as the prior deadline.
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
    create trigger push_deliveries_defer_quiet_hours
      before insert or update on push_deliveries
      for each row
      execute function push_deliveries_defer_quiet_hours()
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists push_deliveries_defer_quiet_hours on push_deliveries`.execute(
    database,
  );
  await sql`drop trigger if exists notification_deliveries_defer_quiet_hours on notification_deliveries`.execute(
    database,
  );
  await sql`drop function if exists push_deliveries_defer_quiet_hours()`.execute(
    database,
  );
  await sql`drop function if exists notification_deliveries_defer_quiet_hours()`.execute(
    database,
  );
  // Rollback must not lose pending delivery work: before the digest rows are
  // dropped, hand the originals that an unsent digest replaced back to the
  // email queue. Digests that were already sent stay skipped (the learner
  // saw them); only unsent digest deliveries have their originals requeued.
  await sql`
    update notification_deliveries d
    set status = 'pending',
        last_error = null,
        locked_until = null,
        replaced_by_digest_id = null,
        updated_at = current_timestamp
    from notification_digests dg
    where d.replaced_by_digest_id = dg.id
      and dg.channel = 'email'
      and d.channel = 'email'
      and d.status = 'skipped'
      and d.last_error = 'Suppressed during notification quiet hours'
      and not exists (
        select 1
        from notification_deliveries dd
        where dd.digest_id = dg.id
          and dd.channel = 'email'
          and dd.status = 'sent'
      )
  `.execute(database);
  // Push originals are linked to the digest that actually consolidated them.
  // Requeue them only when that digest was never sent; a sent digest keeps
  // the original skipped (the learner already saw it). Rows skipped before
  // the link existed have no digest id: resolve the digest whose finalization
  // retired them (same finalization timestamp on the occurrence and the
  // skipped original), so an older overlapping digest cannot stand in for
  // it. A partially delivered digest's remaining-device scope is copied onto
  // the requeued original; an empty failed scope leaves the original's own
  // scope alone.
  await sql`
    with resolved as (
      select
        p.id as delivery_id,
        coalesce(
          p.replaced_by_digest_id,
          (
            select cdg.id
            from notification_digests cdg
            join notification_quiet_hours_occurrences co
              on co.id = cdg.occurrence_id
            join notifications n
              on n.id = p.notification_id
            where cdg.channel = 'push'
              and co.user_id = n.recipient_user_id
              and n.created_at >= co.scheduled_start_at
              and n.created_at < co.scheduled_end_at
              and co.updated_at = p.updated_at
            order by cdg.created_at asc, cdg.id asc
            limit 1
          )
        ) as digest_id
      from push_deliveries p
      where p.source = 'notification'
        and p.status = 'skipped'
        and p.last_error = 'Suppressed during notification quiet hours'
    )
    update push_deliveries p
    set status = 'pending',
        last_error = null,
        locked_until = null,
        replaced_by_digest_id = null,
        pending_device_ids = coalesce(
          nullif((
            select pd.pending_device_ids
            from push_deliveries pd
            where pd.dedupe_key = 'notification-digest:' || r.digest_id::text
            limit 1
          ), '{}'::uuid[]),
          p.pending_device_ids
        ),
        updated_at = current_timestamp
    from resolved r, notification_digests dg
    where p.id = r.delivery_id
      and dg.id = r.digest_id
      and dg.channel = 'push'
      and not exists (
        select 1
        from push_deliveries pd
        where pd.dedupe_key = 'notification-digest:' || dg.id::text
          and pd.status = 'sent'
      )
  `.execute(database);
  await sql`delete from push_deliveries where source = 'digest'`.execute(
    database,
  );
  await sql`delete from notification_deliveries where digest_id is not null`.execute(
    database,
  );
  await sql`
    alter table push_deliveries
      drop constraint if exists push_deliveries_source_valid
  `.execute(database);
  await sql`
    alter table push_deliveries
      add constraint push_deliveries_source_valid
      check (source in ('notification', 'chat'))
  `.execute(database);
  await sql`
    alter table notification_deliveries
      drop constraint if exists notification_deliveries_target_valid
  `.execute(database);
  // A row held by quiet hours had its retry deadline pushed to the window
  // end. Rolling back the hold logic must hand the previous worker the
  // original deadline back, or pending originals wait for a window that no
  // longer exists. Unmarked rows (never deferred) stay untouched.
  await sql`
    update notification_deliveries
    set next_attempt_at = quiet_hours_prior_next_attempt_at,
        updated_at = current_timestamp
    where quiet_hours_prior_next_attempt_at is not null
      and status = 'pending'
  `.execute(database);
  await sql`
    update push_deliveries
    set next_attempt_at = quiet_hours_prior_next_attempt_at,
        updated_at = current_timestamp
    where quiet_hours_prior_next_attempt_at is not null
      and status = 'pending'
  `.execute(database);
  await sql`
    drop index if exists notification_deliveries_digest_channel_unique
  `.execute(database);
  await sql`
    alter table notification_deliveries
      drop column if exists quiet_hours_prior_next_attempt_at,
      drop column if exists replaced_by_digest_id,
      drop column if exists digest_id
  `.execute(database);
  await sql`
    alter table push_deliveries
      drop column if exists quiet_hours_prior_next_attempt_at,
      drop column if exists replaced_by_digest_id
  `.execute(database);
  await sql`
    alter table notification_deliveries alter column notification_id set not null
  `.execute(database);
  await sql`
    drop index if exists idx_notification_digests_channel_created
  `.execute(database);
  await sql`drop table if exists notification_digests`.execute(database);
  await sql`
    drop index if exists idx_notification_quiet_hours_occurrences_user_open
  `.execute(database);
  await sql`
    drop index if exists idx_notification_quiet_hours_occurrences_due
  `.execute(database);
  await sql`
    drop index if exists notification_quiet_hours_occurrence_slot_unique
  `.execute(database);
  await sql`drop table if exists notification_quiet_hours_occurrences`.execute(
    database,
  );
  await sql`
    drop index if exists idx_notification_quiet_hours_overrides_user
  `.execute(database);
  await sql`
    drop index if exists notification_quiet_hours_today_unique
  `.execute(database);
  await sql`drop table if exists notification_quiet_hours_overrides`.execute(
    database,
  );
  await sql`drop table if exists notification_quiet_hours_schedules`.execute(
    database,
  );
}
