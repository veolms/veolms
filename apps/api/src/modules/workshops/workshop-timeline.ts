import {
  WORKSHOP_JOIN_OPENS_MINUTES_BEFORE,
  WORKSHOP_TIMELINE_PAGE_SIZE,
  workshopTimelineStates,
  type OrderFilterMode,
  type WorkshopTimelineItem,
  type WorkshopTimelineQuery,
  type WorkshopTimelineResponse,
  type WorkshopTimelineState,
} from "@veolms/contracts";
import type {
  Database,
  LiveSessionState,
  WorkshopSessionDelivery,
} from "@veolms/database";
import { sql, type Kysely, type SqlBool } from "kysely";

import { containsPattern } from "../../lib/like-pattern.ts";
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

/** Its host has our own room open, before or after the planned time. */
const running = (session: "s" | "at") =>
  sql<boolean>`coalesce(${sql.ref(`${session}.delivery`)} = 'live'
    and ${sql.ref(`${session}.live_state`)} = 'live', false)`;

/** `sessionStateOf` is not "ended", for a session `s`. */
const notOver = (now: Date) => sql<boolean>`(case
  when ${running("s")} then true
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
        .orderBy(running("s"), "desc")
        .orderBy(sql`case when ${notOver(now)} then s.starts_at end`, "asc")
        .orderBy("s.starts_at", "desc")
        .orderBy("s.id")
        .limit(1)
        .as("at"),
    (join) => join.onTrue(),
  );
}

/** As `liveStateOf` on the page tells it, from the session a row stands at. */
const stateAt = (now: Date) => sql<WorkshopTimelineState>`(case
  when workshops.status <> 'published' then workshops.status
  when not coalesce(at.open, true) then 'ended'
  when ${running("at")} or at.starts_at <= ${now} then 'live'
  when at.starts_at <= ${new Date(
    now.getTime() + WORKSHOP_JOIN_OPENS_MINUTES_BEFORE * 60_000,
  )} then 'soon'
  else 'upcoming'
end)`;

/** A cancelled meeting is nowhere. */
const listed = sql<SqlBool>`not (
  workshops.kind = 'meeting' and workshops.status = 'cancelled')`;

const inStates = (
  now: Date,
  states: WorkshopTimelineState[] | undefined,
  mode: OrderFilterMode | undefined,
) => {
  if (!states?.length) return sql<SqlBool>`true`;
  const chosen = sql<SqlBool>`${stateAt(now)} in (${sql.join(states)})`;
  return mode === "exclude" ? sql<SqlBool>`not ${chosen}` : chosen;
};

const matches = (search: string | undefined) => {
  if (!search) return sql<SqlBool>`true`;
  const pattern = containsPattern(search);
  return sql<SqlBool>`(workshops.title ilike ${pattern}
    or host.display_name ilike ${pattern}
    or courses.title ilike ${pattern})`;
};

type TimelineFilter = Pick<
  WorkshopTimelineQuery,
  "kind" | "search" | "status" | "statusMode"
> & { now: Date };

export async function listTimeline(
  database: Kysely<Database>,
  input: TimelineFilter & { offset: number },
): Promise<TimelineRow[]> {
  const { now } = input;
  const state = stateAt(now);
  const over = sql`${state} in ('ended', 'cancelled')`;
  return (
    (await standsAt(database, now)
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
      .where(listed)
      .where(matches(input.search))
      .where(inStates(now, input.status, input.statusMode))
      // On now, then by day, then those without a day to come; what is over last.
      .orderBy(
        sql`case
        when ${over} then 3
        when not coalesce(at.open, false) then 2
        when ${state} = 'live' then 0
        else 1
      end`,
      )
      .orderBy(
        sql`case when not ${over} and at.open then at.starts_at end`,
        "asc",
      )
      .orderBy(
        sql`case when ${over} then coalesce(at.starts_at, workshops.updated_at)
        else workshops.updated_at end`,
        "desc",
      )
      .orderBy("workshops.id")
      .limit(WORKSHOP_TIMELINE_PAGE_SIZE)
      .offset(input.offset)
      .execute()) as TimelineRow[]
  );
}

export async function countTimeline(
  database: Kysely<Database>,
  input: TimelineFilter,
): Promise<Pick<WorkshopTimelineResponse, "total" | "counts">> {
  const { now } = input;
  const rows = await standsAt(database, now)
    .clearSelect()
    .select([
      "workshops.kind",
      stateAt(now).as("state"),
      sql<number>`count(*)::int`.as("all"),
      sql<number>`(count(*) filter (where workshops.kind = ${input.kind}
        and ${matches(input.search)}
        and ${inStates(now, input.status, input.statusMode)}))::int`.as(
        "found",
      ),
    ])
    .where(listed)
    // By its place: the state holds times that are sent along each time.
    .groupBy(["workshops.kind", sql`2`])
    .execute();
  const none = () =>
    Object.fromEntries(
      workshopTimelineStates.map((state) => [state, 0]),
    ) as Record<WorkshopTimelineState, number>;
  const counts = { meeting: none(), workshop: none() };
  let total = 0;
  for (const row of rows) {
    counts[row.kind][row.state] = row.all;
    total += row.found;
  }
  return { total, counts };
}

export function presentTimelineItem(
  row: TimelineRow,
  invitedCount: number,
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
  };
}
