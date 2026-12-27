import {
  WORKSHOP_TIMELINE_PAGE_SIZE,
  WORKSHOP_TIMELINE_PEOPLE,
  type WorkshopKind,
  type WorkshopTimelineItem,
  type WorkshopTimelinePart,
  type WorkshopTimelineResponse,
} from "@veolms/contracts";
import type {
  Database,
  LiveSessionState,
  WorkshopSessionDelivery,
} from "@veolms/database";
import { sql, type Kysely, type SqlBool } from "kysely";

import { containsPattern } from "../../lib/like-pattern.ts";
import { displayAvatarUrl } from "../avatars/index.ts";
import { audienceOf, sessionStateOf } from "./workshop-links.ts";
import { presentHost } from "./workshops.presenter.ts";
import { withJoins, type WorkshopDetailRow } from "./workshops.repository.ts";

/** The staff Live page's one list (GET /workshops/admin/timeline). */

interface TimelineRow extends WorkshopDetailRow {
  session_count: number;
  /** The session the row stands at: see `standsAt`. */
  session_id: string | null;
  session_starts_at: Date | null;
  session_ends_at: Date | null;
  session_delivery: WorkshopSessionDelivery | null;
  session_live_state: LiveSessionState | null;
}

interface TimelinePeople {
  people: WorkshopTimelineItem["people"];
  count: number;
}

/** `sessionStateOf` is not "ended", for a session `s`. */
const notOver = (now: Date) => sql<boolean>`(case
  when s.delivery = 'live' and s.live_state = 'live' then true
  when s.delivery = 'live' and s.live_state = 'ended' then false
  else s.ends_at > ${now}
end)`;

/** The running or next session of each workshop; when all are over, the last. */
function standsAt(database: Kysely<Database>, now: Date) {
  return withJoins(database).leftJoinLateral(
    (eb) =>
      eb
        .selectFrom("workshop_sessions as s")
        .select([
          "s.id",
          "s.starts_at",
          "s.ends_at",
          "s.delivery",
          "s.live_state",
          notOver(now).as("open"),
        ])
        .whereRef("s.workshop_id", "=", "workshops.id")
        .orderBy(notOver(now), "desc")
        .orderBy(sql`case when ${notOver(now)} then s.starts_at end`, "asc")
        .orderBy("s.starts_at", "desc")
        .orderBy("s.id")
        .limit(1)
        .as("at"),
    (join) => join.onTrue(),
  );
}

/** A draft is ahead whatever its days say; a cancelled meeting is nowhere. */
const inPart = {
  ahead: sql<SqlBool>`(workshops.status = 'draft' or (
    workshops.status = 'published' and coalesce(at.open, true)))`,
  earlier: sql<SqlBool>`((workshops.status = 'published' and not at.open)
    or (workshops.status = 'cancelled' and workshops.kind = 'workshop'))`,
} satisfies Record<WorkshopTimelinePart, unknown>;

const matches = (search: string | undefined) => {
  if (!search) return sql<SqlBool>`true`;
  const pattern = containsPattern(search);
  return sql<SqlBool>`(workshops.title ilike ${pattern}
    or host.display_name ilike ${pattern}
    or courses.title ilike ${pattern})`;
};

export async function listTimeline(
  database: Kysely<Database>,
  input: {
    kind: WorkshopKind;
    part: WorkshopTimelinePart;
    search?: string | undefined;
    offset: number;
    now: Date;
  },
): Promise<TimelineRow[]> {
  const { now, part } = input;
  const query = standsAt(database, now)
    .select([
      "at.id as session_id",
      "at.starts_at as session_starts_at",
      "at.ends_at as session_ends_at",
      "at.delivery as session_delivery",
      "at.live_state as session_live_state",
      sql<number>`(
        select count(*)::int from workshop_sessions s where s.workshop_id = workshops.id
      )`.as("session_count"),
    ])
    .where("workshops.kind", "=", input.kind)
    .where(inPart[part])
    .where(matches(input.search));
  const ordered =
    part === "ahead"
      ? query
          // On now, then by day, then those without a day still to come.
          .orderBy(
            sql`case
              when not coalesce(at.open, false) then 2
              when workshops.status = 'published'
                and (at.live_state = 'live' or at.starts_at <= ${now}) then 0
              else 1
            end`,
          )
          .orderBy(sql`case when at.open then at.starts_at end`, "asc")
          .orderBy("workshops.updated_at", "desc")
      : query.orderBy(
          sql`coalesce(at.starts_at, workshops.updated_at)`,
          "desc",
        );
  return (await ordered
    .orderBy("workshops.id")
    .limit(WORKSHOP_TIMELINE_PAGE_SIZE)
    .offset(input.offset)
    .execute()) as TimelineRow[];
}

export async function countTimeline(
  database: Kysely<Database>,
  input: { kind: WorkshopKind; search?: string | undefined; now: Date },
): Promise<Pick<WorkshopTimelineResponse, "totals" | "counts">> {
  const found = sql`workshops.kind = ${input.kind} and ${matches(input.search)}`;
  return await standsAt(database, input.now)
    .clearSelect()
    .select([
      sql<number>`(count(*) filter (where ${found} and ${inPart.ahead}))::int`.as(
        "ahead",
      ),
      sql<number>`(count(*) filter (where ${found} and ${inPart.earlier}))::int`.as(
        "earlier",
      ),
      sql<number>`(count(*) filter (
        where workshops.kind = 'meeting' and ${inPart.ahead}))::int`.as(
        "meetings",
      ),
      sql<number>`(count(*) filter (
        where workshops.kind = 'workshop' and ${inPart.ahead}))::int`.as(
        "workshops",
      ),
    ])
    .executeTakeFirstOrThrow()
    .then(({ ahead, earlier, meetings, workshops }) => ({
      totals: { ahead, earlier },
      counts: { meetings, workshops },
    }));
}

/**
 * The first guests of each meeting, with how many there are: names and
 * faces only. For who may read a meeting (`workshop.read`), as its own page.
 */
export async function listTimelinePeople(
  database: Kysely<Database>,
  meetingIds: string[],
): Promise<Map<string, TimelinePeople>> {
  const found = new Map<string, TimelinePeople>();
  if (meetingIds.length === 0) return found;
  const guests = database
    .selectFrom("workshop_registrations as r")
    .innerJoin("workshops as w", "w.id", "r.workshop_id")
    .innerJoin("users as u", "u.id", "r.user_id")
    .select([
      "r.workshop_id",
      "r.user_id",
      "u.display_name",
      "u.avatar_data_url",
      // The order the open meeting lists them in.
      sql<number>`row_number() over (
        partition by r.workshop_id
        order by r.registered_at, u.display_name, r.user_id)::int`.as("place"),
      sql<number>`(count(*) over (partition by r.workshop_id))::int`.as(
        "total",
      ),
    ])
    .where("r.workshop_id", "in", meetingIds)
    .where("r.cancelled_at", "is", null)
    .where("r.declined_at", "is", null)
    .whereRef("r.user_id", "!=", "w.host_user_id");
  const rows = await database
    .selectFrom(guests.as("guest"))
    .selectAll()
    .where("place", "<=", WORKSHOP_TIMELINE_PEOPLE)
    .orderBy("place")
    .execute();
  for (const row of rows) {
    const entry = found.get(row.workshop_id) ?? {
      people: [],
      count: row.total,
    };
    entry.people.push({
      userId: row.user_id,
      name: row.display_name ?? "Learner",
      avatarUrl: displayAvatarUrl(row.avatar_data_url),
    });
    found.set(row.workshop_id, entry);
  }
  return found;
}

export function presentTimelineItem(
  row: TimelineRow,
  invitedCount: number,
  guests: TimelinePeople | undefined,
  now: Date,
): WorkshopTimelineItem {
  const { session_starts_at: startsAt, session_ends_at: endsAt } = row;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    status: row.status,
    coverUrl: row.cover_url,
    host: presentHost(row),
    courseTitle: row.course_title,
    priceMinor: row.price_minor,
    currency: row.currency,
    capacity: row.capacity,
    sessionCount: row.session_count,
    kind: row.kind,
    linkAccess: row.link_access,
    registrationCount: Number(row.registration_count),
    audience: audienceOf(row),
    invitedCount,
    joinedCount: Number(row.joined_count),
    updatedAt: row.updated_at.toISOString(),
    session:
      row.session_id && startsAt && endsAt
        ? {
            id: row.session_id,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            delivery: row.session_delivery!,
            state: sessionStateOf(
              {
                starts_at: startsAt,
                ends_at: endsAt,
                delivery: row.session_delivery!,
                live_state: row.session_live_state!,
              },
              now,
            ),
          }
        : null,
    people: guests?.people ?? [],
    peopleCount: guests?.count ?? 0,
  };
}
