/**
 * Who a WhatsApp campaign goes to, as SQL. The same audience shape and
 * segments as marketing email, so one picker serves both. A person can get
 * it with a verified number that agreed to offers, not stopped since, and
 * not a US number.
 */
import type { WhatsAppAudience, WhatsAppSegment } from "@veolms/contracts";
import { sql, type RawBuilder } from "kysely";

import { leadsQuery, type LeadSource } from "../marketing/marketing-leads.ts";
import { NON_US_AREA_CODES } from "./us-numbers.ts";

/** A student: the student role in either role system, or any enrollment. */
const studentIds = sql`(
  select ur.user_id from user_roles ur join roles r on r.id = ur.role_id where r.name = 'student'
  union
  select ra.user_id from role_assignments ra join roles r on r.id = ra.role_id where r.name = 'student'
  union
  select e.user_id from enrollments e
)`;

/** Course access that is on now. */
const activeEnrollment = (alias: string) =>
  sql.raw(
    `${alias}.status = 'active' and (${alias}.access_expires_at is null or ${alias}.access_expires_at > now())`,
  );

export const WHATSAPP_LEADS: LeadSource = {
  recipients: "whatsapp_campaign_recipients",
  messages: "whatsapp_campaigns",
  messageId: "campaign_id",
  repliedAt: "replied_at",
  contact: "phone_no",
  reachable: () => sql`u.is_deleted = false and not exists (
    select 1 from whatsapp_contacts k
    where k.phone_no = u.phone_no and k.marketing_opted_out_at is not null
      and (k.marketing_opted_in_at is null
        or k.marketing_opted_out_at >= k.marketing_opted_in_at)
  )`,
};

const uuidArray = (ids: readonly string[]) => sql`${sql.val(ids)}::uuid[]`;

function segmentCondition(segment: WhatsAppSegment): RawBuilder<unknown> {
  switch (segment.type) {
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
        select l.user_id from (${leadsQuery(WHATSAPP_LEADS, segment.days)}) l
      )`;
  }
}

export type LeftOutReason =
  "no_verified_number" | "not_agreed" | "stopped" | "us_number";

/**
 * `(user_id, phone_no, left_out)` for everyone in the audience; `left_out`
 * is null for those who can get it.
 */
export function audienceQuery(audience: WhatsAppAudience): RawBuilder<{
  user_id: string;
  phone_no: string | null;
  left_out: LeftOutReason | null;
}> {
  const exclude = audience.excludeCourseIds.length
    ? sql`and not exists (
        select 1 from enrollments x
        where x.user_id = u.id and x.course_id = any(${uuidArray(audience.excludeCourseIds)})
          and ${activeEnrollment("x")}
      )`
    : sql``;
  return sql`
    select u.id as user_id, u.phone_no,
      case
        when u.phone_no is null or u.phone_verified_at is null then 'no_verified_number'
        when c.marketing_opted_out_at is not null
          and (c.marketing_opted_in_at is null
            or c.marketing_opted_out_at >= c.marketing_opted_in_at) then 'stopped'
        when c.marketing_opted_in_at is null then 'not_agreed'
        when u.phone_no ~ '^\\+1[0-9]{10}$'
          and not (substr(u.phone_no, 3, 3) = any(${sql.val(NON_US_AREA_CODES)}::text[])) then 'us_number'
      end as left_out
    from users u
    left join whatsapp_contacts c on c.phone_no = u.phone_no
    where u.is_deleted = false
      and ${segmentCondition(audience.segment)}
      ${exclude}
  `;
}
