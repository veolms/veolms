import {
  isOpenEndedSession,
  workshopSessionState,
  type WorkshopTimelineItem,
  type WorkshopTimelineState,
} from "@veolms/contracts";

/** Where a meeting or workshop stands now, on the staff Live page. */
export type LiveState = WorkshopTimelineState;

type Session = NonNullable<WorkshopTimelineItem["session"]>;
type Timed<Of = Session> = Pick<WorkshopTimelineItem, "status"> & {
  session: Of | null;
};
/** What tells whether a session runs. */
type Clocked = Pick<Session, "state" | "delivery" | "startsAt" | "endsAt">;

/** Its session still to come or running; the server's word that a room is on or over counts. */
export function sessionAhead<Of extends Clocked>(
  item: Timed<Of>,
  now: number,
): Of | null {
  const { session } = item;
  if (!session || session.state === "ended") return null;
  // Our own room runs until it is ended, also past its planned time.
  if (session.state === "live" && session.delivery === "live") return session;
  return workshopSessionState(
    session.startsAt,
    session.endsAt,
    new Date(now),
  ) === "ended"
    ? null
    : session;
}

export function liveStateOf(item: Timed<Clocked>, now: number): LiveState {
  if (item.status === "draft" || item.status === "cancelled")
    return item.status;
  if (!item.session) return "upcoming";
  const session = sessionAhead(item, now);
  if (!session) return "ended";
  if (session.state === "live") return "live";
  const state = workshopSessionState(
    session.startsAt,
    session.endsAt,
    new Date(now),
  );
  return state === "live"
    ? "live"
    : state === "join_open"
      ? "soon"
      : "upcoming";
}

const noon = (time: number) => new Date(time).setHours(12, 0, 0, 0);
/** Whole days from today in the reader's own calendar: 0 today, 1 tomorrow. */
export const daysAhead = (iso: string, now: number) =>
  Math.round((noon(Date.parse(iso)) - noon(now)) / 86_400_000);

/** "7:00 pm" */
export const clock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .replace(/\s/gu, " ")
    .toLowerCase();

/** "Today", "Tomorrow", "Wed 30 Dec"; with the year when it is another one. */
export function dayName(iso: string, now: number): string {
  const near = { "-1": "Yesterday", "0": "Today", "1": "Tomorrow" }[
    String(daysAhead(iso, now))
  ];
  if (near) return near;
  const date = new Date(iso);
  return date
    .toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(date.getFullYear() === new Date(now).getFullYear()
        ? {}
        : { year: "numeric" }),
    })
    .replace(",", "");
}

/** "today", or "on Sat 2 Jan", inside a sentence. */
export function onDay(iso: string, now: number): string {
  const name = dayName(iso, now);
  return /^(?:Yesterday|Today|Tomorrow)$/u.test(name)
    ? name.toLowerCase()
    : `on ${name}`;
}

/** "7:00 to 8:30 pm"; "since 7:00 pm" for a meeting without a planned end. */
export function clockSpan(startsAt: string, endsAt: string): string {
  const from = clock(startsAt);
  if (isOpenEndedSession(startsAt, endsAt)) return `since ${from}`;
  const to = clock(endsAt);
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from} to ${to}`;
}
