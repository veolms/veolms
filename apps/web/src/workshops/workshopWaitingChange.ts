import type { SessionDraft } from "./WorkshopSessionsField";
import { sessionDraftInstants } from "./WorkshopSessionsField";
import { DURATION_OPTIONS, formatWorkshopPrice } from "./workshopHelpers";

/**
 * The parts of a published workshop that wait for Save. Learners are told of
 * a new time by email, and a price is live at once, so neither goes out
 * while it is still being picked or typed.
 */
export interface WaitingParts {
  sessions: SessionDraft[];
  isPaid: boolean;
  priceRupees: string;
  /** Seats are only sold: they wait along when a free workshop gets a price. */
  hasCapacity: boolean;
  capacity: string;
}

export interface WaitingChange {
  title: string;
  /** What learners see now and what they will see. */
  text: string;
  /** The price is part of it. */
  priceWaits: boolean;
  /** How many people get an email and a notice when it is saved. */
  tells: number;
}

/** A session passing from upcoming to over is not a change someone made. */
export function sameSessions(
  left: readonly SessionDraft[],
  right: readonly SessionDraft[],
): boolean {
  const text = (sessions: readonly SessionDraft[]) =>
    JSON.stringify(sessions.map(({ state: _state, ...session }) => session));
  return text(left) === text(right);
}

/** The fields of one session that were changed here. */
function changedFields(
  before: SessionDraft,
  mine: SessionDraft,
): Partial<SessionDraft> {
  const changed = Object.fromEntries(
    Object.entries(mine).filter(
      ([field, value]) =>
        field !== "state" && value !== before[field as keyof SessionDraft],
    ),
  ) as Partial<SessionDraft>;
  // A start is only right in the zone it was picked in.
  const { startsWall, timeZone } = mine;
  return changed.startsWall || changed.timeZone
    ? { ...changed, startsWall, timeZone }
    : changed;
}

/**
 * The sessions that wait for Save, on top of what someone else saved since:
 * only the fields changed here differ. A session added elsewhere stays, one
 * removed elsewhere stays away. One added here that the server has already,
 * its answer lost on the way, is not added again.
 */
export function rebaseSessions(
  before: readonly SessionDraft[],
  mine: readonly SessionDraft[],
  server: readonly SessionDraft[],
): SessionDraft[] {
  const byId = (sessions: readonly SessionDraft[], id?: string) =>
    sessions.find((session) => session.id !== undefined && session.id === id);
  const kept = server.flatMap((session) => {
    const old = byId(before, session.id);
    const own = byId(mine, session.id);
    if (!old) return [session];
    return own ? [{ ...session, ...changedFields(old, own) }] : [];
  });
  const addedElsewhere = server.filter(({ id }) => !byId(before, id));
  const added = mine.filter(
    (session) =>
      session.id === undefined &&
      !addedElsewhere.some((other) => {
        const { id, key } = other;
        const changed = changedFields(other, { ...session, id, key });
        return Object.keys(changed).length === 0;
      }),
  );
  return [...kept, ...added];
}

/** "Wed 30 Dec, 21:00", in the session's own zone, as its picker writes it. */
function startLabel(session: SessionDraft, withWeekday: boolean): string {
  const [date = "", time = ""] = session.startsWall.split("T");
  // The wall date is read as UTC only to name its day and month.
  const day = new Date(`${date}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(
      day,
    );
  const label = `${part({ day: "numeric" })} ${part({ month: "short" })}, ${time}`;
  return withWeekday ? `${part({ weekday: "short" })} ${label}` : label;
}

function durationLabel(minutes: number): string {
  return (
    DURATION_OPTIONS.find(([value]) => Number(value) === minutes)?.[1] ??
    `${minutes} minutes`
  );
}

/** Has a start or an end that learners have in their calendars moved? */
function moved(before: SessionDraft, after: SessionDraft): boolean {
  const old = sessionDraftInstants(before);
  const next = sessionDraftInstants(after);
  if (!old || !next) return before.startsWall !== after.startsWall;
  return (
    old.startsAt.getTime() !== next.startsAt.getTime() ||
    old.endsAt.getTime() !== next.endsAt.getTime()
  );
}

const zoneLabel = (session: SessionDraft) =>
  ` (${session.timeZone.replace(/_/g, " ")})`;

/** The start learners still see for a session whose new one waits. */
export function learnersStillSee(
  saved: readonly SessionDraft[],
  session: SessionDraft,
): string | null {
  const before = saved.find(({ id }) => id && id === session.id);
  if (!before) return null;
  const zones = before.timeZone !== session.timeZone;
  if (!zones && before.startsWall === session.startsWall) return null;
  return `${startLabel(before, false)}${zones ? zoneLabel(before) : ""}`;
}

function movedText(before: SessionDraft, after: SessionDraft): string {
  const zones = before.timeZone !== after.timeZone;
  const start = (session: SessionDraft) =>
    `${startLabel(session, true)}${zones ? zoneLabel(session) : ""}`;
  return zones || before.startsWall !== after.startsWall
    ? `${start(before)} becomes ${start(after)}.`
    : `${durationLabel(before.durationMinutes)} becomes ${durationLabel(after.durationMinutes)}.`;
}

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** What waits for Save, in words, or null when nothing does. */
export function describeWaitingChange({
  saved,
  now,
  priceApplies,
  currency,
  invited,
}: {
  saved: WaitingParts;
  now: WaitingParts;
  /** A workshop for one course has no price. */
  priceApplies: boolean;
  currency: string;
  invited: number;
}): WaitingChange | null {
  const sessionsWait = !sameSessions(saved.sessions, now.sessions);
  const priceWaits =
    priceApplies &&
    (saved.isPaid !== now.isPaid ||
      (now.isPaid && saved.priceRupees !== now.priceRupees));
  if (!sessionsWait && !priceWaits) return null;

  const lines: string[] = [];
  let title = "The new price is not out yet";
  let tells = 0;
  if (sessionsWait) {
    const kept = now.sessions.flatMap((session, index) => {
      const before = saved.sessions.find(({ id }) => id && id === session.id);
      return before ? [{ before, session, index }] : [];
    });
    const times = kept.filter(({ before, session }) => moved(before, session));
    const added = now.sessions.length - kept.length;
    const removed = saved.sessions.length - kept.length;
    if (times.length > 0) tells = invited;
    title =
      times.length > 0 && added + removed === 0
        ? times.length === 1
          ? "The new time is not out yet"
          : "The new times are not out yet"
        : added > 0 && removed + times.length === 0
          ? added === 1
            ? "The new session is not out yet"
            : "The new sessions are not out yet"
          : "The changed sessions are not out yet";
    if (times.length > 2)
      lines.push(`${times.length} sessions get a new time.`);
    else
      for (const { before, session, index } of times)
        lines.push(
          `${now.sessions.length > 1 ? `Day ${index + 1}: ` : ""}${movedText(before, session)}`,
        );
    if (added > 0)
      lines.push(`${count(added, "session is", "sessions are")} added.`);
    if (removed > 0)
      lines.push(`${count(removed, "session is", "sessions are")} removed.`);
  }
  if (priceWaits) {
    if (sessionsWait) title = "The changes are not out yet";
    const price = (parts: WaitingParts) =>
      formatWorkshopPrice(
        parts.isPaid ? Math.round(Number(parts.priceRupees) * 100) : null,
        currency,
      );
    lines.push(`${price(saved)} becomes ${price(now)}.`);
  }
  lines.push(
    tells > 0
      ? `${count(tells, "learner gets", "learners get")} one email and one notice.`
      : "Nobody is emailed about it.",
  );
  return { title, text: lines.join(" "), priceWaits, tells };
}
