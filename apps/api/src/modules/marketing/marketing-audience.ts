import type {
  MarketingAudience,
  MarketingAudiencePreviewResponse,
  MarketingLeftOutReason,
  MarketingSegment,
} from "@veolms/contracts";
import { scopeRowCondition } from "@veolms/api-core";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import {
  personMatches,
  withReach,
  type MarketingChannel,
  type ReachedPerson,
} from "./marketing-channel.ts";
import { leadsQuery } from "./marketing-leads.ts";
import { markerOf } from "./marketing-optout-markers.ts";

/**
 * Who a campaign goes to, as SQL (creator-features/34 §2), for email and
 * WhatsApp alike: one ready segment, students picked one by one and the
 * people of saved lists, less whoever is left out. Everyone in it comes
 * once, with the reason when the channel can't write to them.
 */

/** A student: the student role in either role system, or any enrollment. */
const studentIds = sql`(
  select ur.user_id from user_roles ur join roles r on r.id = ur.role_id where r.name = 'student'
  union
  select ra.user_id from role_assignments ra join roles r on r.id = ra.role_id where r.name = 'student'
  union
  select e.user_id from enrollments e
)`;

/** Course access that is on now. */
export const activeEnrollment = (alias: string) =>
  sql.raw(
    `${alias}.status = 'active' and (${alias}.access_expires_at is null or ${alias}.access_expires_at > now())`,
  );

/**
 * Can get marketing email at all (also checked again when it is sent). Only
 * the people of the scope the query runs for, stated here as well as kept
 * by the database: a job that one day asks across scopes finds nobody,
 * rather than everybody.
 */
export const canReceiveMarketing = () => sql`
  ${scopeRowCondition("u")}
  and u.is_deleted = false
  and u.email is not null
  -- Only an address its owner has confirmed (a sign-in code, Google). Staff
  -- can add people by address, one by one or a list at a time: without this
  -- an academy could have marketing email sent to any list of strangers.
  and u.email_verified_at is not null
  and not exists (
    select 1 from email_suppressions s where s.email = lower(u.email)
  )
  and not exists (
    select 1 from notification_preferences p
    where p.user_id = u.id
      and p.notification_type = 'marketing.email'
      and p.channel = 'email'
      and p.enabled = false
  )
  -- Nor unsubscribed before they had an account, unless they turned it on.
  and (
    (
      not exists (
        select 1 from marketing_email_optouts o where o.email = lower(u.email)
      )
      and not exists (
        select 1 from marketing_optout_markers m
        where m.email_hash = ${markerOf(sql`u.email`)}
      )
    )
    or exists (
      select 1 from notification_preferences p
      where p.user_id = u.id
        and p.notification_type = 'marketing.email'
        and p.channel = 'email'
        and p.enabled
    )
  )
`;

/** The same rules for a campaign, with who was found in a list let in. */
export const EMAIL: MarketingChannel = {
  recipients: "marketing_email_recipients",
  messages: "marketing_emails",
  messageId: "email_id",
  repliedAt: null,
  contact: "email",
  facts: sql`
    left join email_suppressions s on s.email = lower(c.contact)
    left join marketing_email_optouts o on o.email = lower(c.contact)
    left join marketing_optout_markers m on m.email_hash = ${markerOf(sql`c.contact`)}
    left join notification_preferences pref on pref.user_id = p.user_id
      and pref.notification_type = 'marketing.email' and pref.channel = 'email'
  `,
  leftOut: sql`case
    when c.contact is null then 'no_address'
    when s.email is not null then 'bounced'
    -- What they chose in their account counts over an earlier unsubscribe.
    when not coalesce(pref.enabled, o.email is null and m.email_hash is null) then 'unsubscribed'
    when u.email_verified_at is null and p.person_id is null then 'not_confirmed'
  end`,
};

function uuidArray(ids: readonly string[]): RawBuilder<unknown> {
  return sql`${sql.val(ids)}::uuid[]`;
}

function segmentCondition(
  segment: MarketingSegment,
  channel: MarketingChannel,
): RawBuilder<unknown> {
  switch (segment.type) {
    case "none":
      return sql`false`;
    case "all":
      return sql`u.id in ${studentIds}`;
    case "bought":
      return sql`exists (
        select 1 from enrollments e
        where e.user_id = u.id and e.course_id = any(${uuidArray(segment.courseIds)})
          and ${activeEnrollment("e")}
      )`;
    case "not_bought":
      return sql`u.id in ${studentIds} and not exists (
        select 1 from enrollments e
        where e.user_id = u.id and e.course_id = any(${uuidArray(segment.courseIds)})
          and ${activeEnrollment("e")}
      )`;
    case "workshop": {
      const attendance =
        segment.attendance === "attended"
          ? sql`and cardinality(wr.joined_session_ids) > 0`
          : segment.attendance === "missed"
            ? sql`and cardinality(wr.joined_session_ids) = 0`
            : sql``;
      return sql`exists (
        select 1 from workshop_registrations wr
        where wr.user_id = u.id and wr.workshop_id = ${segment.workshopId}
          and wr.cancelled_at is null ${attendance}
      )`;
    }
    case "new":
      return sql`u.id in ${studentIds}
        and u.created_at >= now() - make_interval(days => ${segment.days})`;
    case "inactive":
      // Has had a course for the whole period and learned nothing in it.
      return sql`exists (
          select 1 from enrollments e
          where e.user_id = u.id and ${activeEnrollment("e")}
            and e.created_at <= now() - make_interval(days => ${segment.days})
        )
        and not exists (
          select 1 from learning_daily_activity a
          where a.user_id = u.id
            and a.activity_date >= current_date - ${segment.days}::int
        )`;
    case "not_started": {
      const courses = segment.courseIds.length
        ? sql`and e.course_id = any(${uuidArray(segment.courseIds)})`
        : sql``;
      return sql`exists (
        select 1 from enrollments e
        where e.user_id = u.id and ${activeEnrollment("e")} ${courses}
          and not exists (
            select 1 from learning_progress lp
            where lp.user_id = e.user_id and lp.course_id = e.course_id
          )
      )`;
    }
    case "leads":
      return sql`u.id in (
        select l.user_id from (${leadsQuery(channel, segment.days)}) l
      )`;
    case "not_opened":
      return sql`exists (
        select 1 from marketing_email_recipients mr
        where mr.email_id = ${segment.emailId} and mr.user_id = u.id
          and mr.status = 'sent' and mr.opened_at is null and mr.clicked_at is null
      )`;
  }
}

/** People of lists a segment takes in, besides students; none for most. */
function segmentOutsiders(
  segment: MarketingSegment,
  channel: MarketingChannel,
): RawBuilder<unknown> | null {
  if (segment.type === "leads") {
    return sql`select l.person_id from (${leadsQuery(channel, segment.days)}) l`;
  }
  return segment.type === "not_opened"
    ? sql`
        select mr.person_id from marketing_email_recipients mr
        where mr.email_id = ${segment.emailId} and mr.status = 'sent'
          and mr.opened_at is null and mr.clicked_at is null
      `
    : null;
}

/** Everyone in the audience, once, and who of them can't be written to. */
export function audienceQuery(
  channel: MarketingChannel,
  audience: MarketingAudience,
): RawBuilder<ReachedPerson> {
  const { segment, excludeCourseIds } = audience;
  const picked = audience.userIds ?? [];
  const lists = audience.listIds ?? [];
  const notUsers = audience.excludeUserIds ?? [];
  const notPeople = audience.excludePersonIds ?? [];
  const contact = sql.ref(channel.contact);

  const students = sql`
    select u.id from users u
    where u.is_deleted = false and ${scopeRowCondition("u")}
      and ${segmentCondition(segment, channel)}
    ${
      picked.length
        ? sql`union
            select u.id from users u
            where u.is_deleted = false and ${scopeRowCondition("u")}
              and u.id = any(${uuidArray(picked)})`
        : sql``
    }
  `;
  const outsiders = segmentOutsiders(segment, channel);
  // A person of a list with an account here is that student.
  const listed =
    lists.length || outsiders
      ? sql`
          select distinct on (coalesce(u.id::text, l.${contact}))
            u.id as user_id, l.id as person_id,
            nullif(l.name, '') as person_name, l.${contact} as address
          from marketing_list_people l
          left join users u on u.is_deleted = false and ${scopeRowCondition("u")}
            and ${channel.contact === "email" ? sql`lower(u.email)` : sql`u.phone_no`}
              = l.${contact}
          where l.${contact} is not null
            and (l.list_id = any(${uuidArray(lists)})
              ${outsiders ? sql`or l.id in (${outsiders})` : sql``})
            ${
              notPeople.length
                ? sql`and l.${contact} not in (
                    select n.${contact} from marketing_list_people n
                    where n.id = any(${uuidArray(notPeople)})
                      and n.${contact} is not null
                  )`
                : sql``
            }
          order by coalesce(u.id::text, l.${contact}), l.id
        `
      : sql`
          select null::uuid as user_id, null::uuid as person_id,
            null::text as person_name, null::text as address
          where false
        `;
  const kept = [
    ...(notUsers.length ? [sql`a.user_id <> all(${uuidArray(notUsers)})`] : []),
    ...(excludeCourseIds.length
      ? [
          sql`a.user_id not in (
            select x.user_id from enrollments x
            where x.course_id = any(${uuidArray(excludeCourseIds)})
              and ${activeEnrollment("x")}
          )`,
        ]
      : []),
  ];
  return withReach(
    channel,
    sql`
      select a.* from (
        select coalesce(st.id, li.user_id) as user_id, li.person_id,
          li.person_name, li.address
        from (${students}) st
        full join (${listed}) li on li.user_id = st.id
      ) a
      ${
        kept.length
          ? sql`where a.user_id is null or (${sql.join(kept, sql` and `)})`
          : sql``
      }
    `,
  );
}

/** How many get it, and how many don't for each reason. */
export async function countAudience(
  database: DatabaseExecutor,
  channel: MarketingChannel,
  audience: MarketingAudience,
): Promise<Map<MarketingLeftOutReason | null, number>> {
  const result = await sql<{
    left_out: MarketingLeftOutReason | null;
    count: string;
  }>`
    select left_out, count(*) as count
    from (${audienceQuery(channel, audience)}) people
    group by left_out
  `.execute(database);
  return new Map(result.rows.map((row) => [row.left_out, Number(row.count)]));
}

/** The people themselves, a page at a time, with the same numbers. */
export async function previewAudience(
  database: DatabaseExecutor,
  channel: MarketingChannel,
  {
    audience,
    show,
    search,
    offset,
    limit,
  }: {
    audience: MarketingAudience;
    show: "everyone" | "getting" | "left_out";
    search?: string | undefined;
    offset: number;
    limit: number;
  },
): Promise<MarketingAudiencePreviewResponse> {
  const shown =
    show === "everyone"
      ? sql`true`
      : show === "getting"
        ? sql`people.left_out is null`
        : sql`people.left_out is not null`;
  const result = await sql<{
    counts: { left_out: MarketingLeftOutReason | null; count: number }[];
    page: ReachedPerson[];
  }>`
    with people as materialized (${audienceQuery(channel, audience)})
    select
      (select coalesce(json_agg(n), '[]') from (
        select left_out, count(*) as count from people
        group by left_out order by count(*) desc
      ) n) as counts,
      (select coalesce(json_agg(m), '[]') from (
        select user_id, person_id, name, contact, left_out from people
        where ${shown} and ${personMatches(search, {
          name: "people.name",
          username: "people.username",
          contact: "people.contact",
        })}
        order by left_out is not null, lower(name), coalesce(user_id, person_id)
        limit ${limit + 1} offset ${offset}
      ) m) as page
  `.execute(database);
  const { counts, page } = result.rows[0]!;
  return {
    canGetIt: counts.find((row) => row.left_out === null)?.count ?? 0,
    leftOut: counts.flatMap((row) =>
      row.left_out ? [{ reason: row.left_out, count: row.count }] : [],
    ),
    people: page.slice(0, limit).map((row) => ({
      userId: row.user_id,
      personId: row.person_id,
      name: row.name,
      contact: row.contact,
      leftOut: row.left_out,
    })),
    nextOffset: page.length > limit ? offset + limit : null,
  };
}
