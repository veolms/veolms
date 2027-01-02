import { sql } from "kysely";
import type { Executor } from "./access.repository.ts";
import {
  recordStartedAccess,
  startedAccess,
  upgradedAccess,
  type StartedAccess,
} from "../outgoing-webhooks/index.ts";
import {
  findPlan,
  isPlanRefunded,
  listParts,
} from "../commerce/emi/emi.repository.ts";

/**
 * Access to linked courses (`course_links`): whoever holds a course also
 * holds every course linked to it, without an order of its own.
 *
 * That access is written as an ordinary grant and enrolment, so every read
 * path (My Courses, the player, discussions, notifications) sees it with no
 * change, marked with source `linked_course` and no order. It is never
 * edited piecemeal: `syncLinkedCourseAccess` works out, for some learners,
 * which linked courses they should hold right now and brings their rows in
 * line. It runs after anything that can change a learner's access (an order
 * paid, refunded or withdrawn, a manual grant, revoke or restore) and for
 * every affected learner when a link is added or removed.
 *
 * The rules:
 * - A learner holds linked course L when they have live access to some
 *   course P linking L that did not itself come from a link (one level, so
 *   links cannot chain or loop).
 * - A row for L the learner got another way (bought it, a bundle, free
 *   enrolment, a manual grant) is left alone while it is live. A lapsed
 *   one (refunded, expired) is taken over by the link.
 * - The link's access lasts as long as the longest parent: lifetime when
 *   any parent is lifetime.
 * - A link can open only some sections of the linked course
 *   (`course_links.section_ids`). The grant opens what the learner's links
 *   open between them: every section when any of them opens the whole
 *   course, otherwise the sections they name, kept on the grant as
 *   `section_ids`. Like the end date, it is worked out at the sync: when
 *   a parent that opened more ends before the others, the grant keeps what
 *   it opened until the learner's next sync.
 * - Staff can extend a learner's linked course (Students → Extend
 *   validity): it then lasts at least until the extension's end, or for
 *   life, whatever its parents do (`extended_until`, `extended_lifetime`).
 * - When no parent is left, the link's rows are marked `expired`, not
 *   `revoked`. `revoked` on a linked row means staff took it away, and a
 *   later sync does not hand it back; "Restore" does.
 */

const SYNC_CHUNK_SIZE = 1000;

/** A staff extension on grant `alias` that has not run out. */
function extensionRuns(alias: "g") {
  return sql.raw(
    `(${alias}.extended_lifetime or coalesce(${alias}.extended_until > now(), false))`,
  );
}

/** Live access to a course, not itself given by a link. */
const parentGrantIsLive = sql`(
  p.status = 'active'
  and p.source <> 'linked_course'
  -- Courses that come with one bought by EMI open with its last EMI.
  and (p.source <> 'emi' or p.section_ids is null)
  and (p.valid_until is null or p.valid_until > now())
)`;

/**
 * For each learner, the linked courses they should hold, until when, and
 * which of their sections (null for all of them, sorted otherwise, so an
 * unchanged answer compares equal to the one stored).
 */
function desiredLinkedAccess(userIds: string[]) {
  // `x`: the learner's own row for the linked course, for an extension staff
  // gave it (Students → Extend validity): the access lasts at least that long.
  return sql`
    select
      p.user_id,
      cl.linked_course_id as course_id,
      case
        when bool_or(p.valid_until is null)
          or bool_or(coalesce(x.extended_lifetime, false)) then null
        else greatest(max(p.valid_until), max(x.extended_until))
      end as valid_until,
      case
        when bool_or(cl.section_ids is null) then null
        else array_agg(distinct s.section_id order by s.section_id)
          filter (where s.section_id is not null)
      end as section_ids
    from access_grants p
    join course_links cl on cl.course_id = p.course_id
    join courses lc on lc.id = cl.linked_course_id and lc.deleted_at is null
    left join access_grants x
      on x.user_id = p.user_id and x.course_id = cl.linked_course_id
    left join lateral unnest(cl.section_ids) as s(section_id) on true
    where p.user_id = any(${userIds}::uuid[])
      and ${parentGrantIsLive}
    group by p.user_id, cl.linked_course_id
  `;
}

/**
 * A link that had taken an EMI learner's course over, and now ends (its own
 * purchase was refunded, or staff took it away): what their EMIs paid for is
 * theirs again. Only their last plan of the course counts: one that ran out
 * before it must not write its own end and sections over the newer one's.
 */
async function giveBackEmiShares(database: Executor, userIds: string[]) {
  const orphaned = await sql<{ id: string; plan_id: string }>`
    select distinct on (g.id) g.id, plan.id as plan_id
    from access_grants g
    join emi_plans plan on plan.user_id = g.user_id
      and plan.course_id = g.course_id and plan.started_at is not null
    where g.user_id = any(${userIds}::uuid[])
      and g.source = 'linked_course'
      and g.status = 'active'
      and not ${extensionRuns("g")}
      and not exists (
        select 1
        from access_grants p
        join course_links cl on cl.course_id = p.course_id
        where p.user_id = g.user_id
          and cl.linked_course_id = g.course_id
          and ${parentGrantIsLive}
      )
    order by g.id, plan.started_at desc
  `.execute(database);
  for (const row of orphaned.rows) {
    if (await isPlanRefunded(database, row.plan_id)) continue;
    const plan = (await findPlan(database, row.plan_id))!;
    const parts = await listParts(database, row.plan_id);
    const paid = parts.filter((part) => part.paid_order_id);
    if (paid.length === parts.length) continue;
    await database
      .updateTable("access_grants")
      .set({
        source: "emi",
        order_id: paid.at(-1)!.paid_order_id,
        section_ids: paid.flatMap((part) => part.section_ids),
        valid_until: plan.access_until,
        updated_at: new Date(),
      })
      .where("id", "=", row.id)
      .execute();
  }
}

async function syncChunk(
  database: Executor,
  userIds: string[],
  isHoldReleased: boolean,
) {
  const opened = await sql<{ started_access: StartedAccess | null }>`
    with desired as (${desiredLinkedAccess(userIds)})
    insert into access_grants
      (id, user_id, course_id, order_id, status, source,
       valid_from, valid_until, section_ids, created_at, updated_at)
    select gen_random_uuid(), d.user_id, d.course_id, null, 'active',
      'linked_course', now(), d.valid_until, d.section_ids, now(), now()
    from desired d
    on conflict (user_id, course_id) do update set
      order_id = null,
      status = 'active',
      source = 'linked_course',
      section_ids = excluded.section_ids,
      valid_from = case
        when access_grants.source = 'linked_course'
          and access_grants.status = 'active'
          then access_grants.valid_from
        else excluded.valid_from
      end,
      valid_until = excluded.valid_until,
      updated_at = now()
    where (
      access_grants.source = 'linked_course'
      and access_grants.status <> 'revoked'
      and (access_grants.status <> 'active'
           or access_grants.valid_until is distinct from excluded.valid_until
           or access_grants.section_ids is distinct from excluded.section_ids)
    ) or (
      access_grants.source <> 'linked_course'
      and (access_grants.status <> 'active'
           or (access_grants.valid_until is not null
               and access_grants.valid_until <= now()))
    ) or (
      -- Part bought by EMI, and the link now gives all of it: for at least
      -- as long, as nothing runs again when a link's access runs out.
      -- shortcut: a link that ends before the EMI access leaves the EMIs as
      -- they are; needs a sweep of ended links to do more.
      access_grants.source = 'emi'
      and access_grants.status = 'active'
      and access_grants.section_ids is not null
      and excluded.section_ids is null
      and (excluded.valid_until is null
           or excluded.valid_until >= access_grants.valid_until)
    )
    returning ${upgradedAccess} as started_access
  `.execute(database);

  const written = await sql<{ started_access: StartedAccess | null }>`
    with desired as (${desiredLinkedAccess(userIds)})
    insert into enrollments
      (id, user_id, course_id, order_id, status, source,
       access_starts_at, access_expires_at, created_at, updated_at)
    select gen_random_uuid(), d.user_id, d.course_id, null, 'active',
      'linked_course', now(), d.valid_until, now(), now()
    from desired d
    on conflict (user_id, course_id) do update set
      order_id = null,
      status = 'active',
      source = 'linked_course',
      access_starts_at = case
        when enrollments.source = 'linked_course'
          and enrollments.status = 'active'
          then enrollments.access_starts_at
        else excluded.access_starts_at
      end,
      access_expires_at = excluded.access_expires_at,
      updated_at = now()
    where (
      enrollments.source = 'linked_course'
      and enrollments.status <> 'revoked'
      and (enrollments.status <> 'active'
           or enrollments.access_expires_at
                is distinct from excluded.access_expires_at)
    ) or (
      enrollments.source <> 'linked_course'
      and (enrollments.status <> 'active'
           or (enrollments.access_expires_at is not null
               and enrollments.access_expires_at <= now()))
    )
    returning ${startedAccess} as started_access
  `.execute(database);
  if (!isHoldReleased) {
    await recordStartedAccess(database, [...opened.rows, ...written.rows]);
  }

  await giveBackEmiShares(database, userIds);

  // Linked rows no parent backs any more, unless staff extended them and
  // the extension still runs.
  await sql`
    update access_grants g
      set status = 'expired', updated_at = now()
    where g.user_id = any(${userIds}::uuid[])
      and g.source = 'linked_course'
      and g.status = 'active'
      and not ${extensionRuns("g")}
      and not exists (
        select 1
        from access_grants p
        join course_links cl on cl.course_id = p.course_id
        where p.user_id = g.user_id
          and cl.linked_course_id = g.course_id
          and ${parentGrantIsLive}
      )
  `.execute(database);

  await sql`
    update enrollments e
      set status = 'expired', updated_at = now()
    where e.user_id = any(${userIds}::uuid[])
      and e.source = 'linked_course'
      and e.status = 'active'
      and not exists (
        select 1 from access_grants g
        where g.user_id = e.user_id and g.course_id = e.course_id
          and ${extensionRuns("g")}
      )
      and not exists (
        select 1
        from access_grants p
        join course_links cl on cl.course_id = p.course_id
        where p.user_id = e.user_id
          and cl.linked_course_id = e.course_id
          and ${parentGrantIsLive}
      )
  `.execute(database);
}

/**
 * Brings these learners' linked-course access in line with their courses.
 * `isHoldReleased`: a refund that did not happen gives back what it held, so
 * no access starts as far as webhooks are concerned.
 */
export async function syncLinkedCourseAccess(
  database: Executor,
  userIds: readonly string[],
  { isHoldReleased = false } = {},
): Promise<void> {
  const unique = [...new Set(userIds)];
  for (let i = 0; i < unique.length; i += SYNC_CHUNK_SIZE) {
    await syncChunk(
      database,
      unique.slice(i, i + SYNC_CHUNK_SIZE),
      isHoldReleased,
    );
  }
}

/**
 * Learners whose linked access may change when `courseId` gains or loses a
 * link to `linkedCourseId`: everyone with a row for the course (live or
 * not, the sync decides), and everyone holding the linked course through a
 * link.
 */
export async function listUserIdsAffectedByLink(
  database: Executor,
  courseId: string,
  linkedCourseId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("access_grants")
    .select("user_id")
    .where((eb) =>
      eb.or([
        eb.and([
          eb("course_id", "=", courseId),
          eb("source", "<>", "linked_course"),
        ]),
        eb.and([
          eb("course_id", "=", linkedCourseId),
          eb("source", "=", "linked_course"),
        ]),
      ]),
    )
    .distinct()
    .execute();
  return rows.map((row) => row.user_id);
}
