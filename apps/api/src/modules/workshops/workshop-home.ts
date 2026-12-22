import { workshopSessionState, type WorkshopHomeCard } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

import { createAccessService } from "../access/index.ts";
import { displayAvatarUrl } from "../avatars/index.ts";
import * as repository from "./workshops.repository.ts";

/** How many workshops the home's strip shows at most. */
const HOME_LIMIT = 8;

function toCard(
  row: repository.HomeSessionRow,
  registered: boolean,
  now: Date,
): WorkshopHomeCard {
  // A class in our own room is live from the moment the host starts it,
  // even a few minutes early, and not before: past its start time with
  // no host yet it is still about to start.
  const roomLive = row.delivery === "live" && row.live_state === "live";
  const byTime = workshopSessionState(row.starts_at, row.ends_at, now);
  const state = roomLive
    ? "live"
    : row.delivery === "live" && byTime === "live"
      ? "join_open"
      : byTime;
  return {
    id: row.workshop_id,
    slug: row.slug,
    title: row.title,
    coverUrl: row.cover_url,
    registered,
    sessionId: row.session_id,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    timeZone: row.time_zone,
    state,
    priceMinor: row.price_minor,
    currency: row.currency,
    delivery: row.delivery,
    hostName: row.host_name,
    hostAvatarUrl: displayAvatarUrl(row.host_avatar),
    kind: row.kind,
  };
}

/**
 * The workshops at the top of a learner's home: theirs (registered, or of
 * one of their courses) and open ones they could still join, never another
 * course's. Each workshop once, at its next session; classes running now
 * first, then the soonest. Empty when nothing is coming up.
 */
export async function learnerHomeWorkshops(
  database: DatabaseExecutor,
  userId: string,
  now: Date,
): Promise<WorkshopHomeCard[]> {
  // A workshop of one of their courses counts as registered.
  const courseIds = [
    ...(await createAccessService().listAccessScopes(database, userId)).keys(),
  ];
  const [mine, open] = await Promise.all([
    repository.listHomeSessions(database, {
      userId,
      now,
      courseIds,
      mine: true,
      limit: HOME_LIMIT,
    }),
    repository.listHomeSessions(database, {
      userId,
      now,
      courseIds,
      mine: false,
      limit: HOME_LIMIT,
    }),
  ]);
  const seen = new Set(mine.map((row) => row.workshop_id));
  const cards = [
    ...mine.map((row) => toCard(row, true, now)),
    ...open
      .filter((row) => !seen.has(row.workshop_id))
      .map((row) => toCard(row, false, now)),
  ];
  const rank = (card: WorkshopHomeCard) => (card.state === "live" ? 0 : 1);
  return cards
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.startsAt.localeCompare(b.startsAt) ||
        Number(b.registered) - Number(a.registered),
    )
    .slice(0, HOME_LIMIT);
}

/**
 * The one workshop older home pages point at: the next one the learner is
 * in, else the soonest open one. Null when there is nothing upcoming.
 */
export async function learnerHomeWorkshop(
  database: DatabaseExecutor,
  userId: string,
  now: Date,
): Promise<WorkshopHomeCard | null> {
  const cards = await learnerHomeWorkshops(database, userId, now);
  return cards.find((card) => card.registered) ?? cards[0] ?? null;
}
