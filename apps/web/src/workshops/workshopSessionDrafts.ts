import type {
  LiveStreamMode,
  WorkshopSessionAdmin,
  WorkshopSessionDelivery,
} from "@veolms/contracts";

import {
  durationMinutes,
  instantToWallValue,
  wallValueToInstant,
} from "./workshopHelpers";

/** A session as the form holds it: a wall-clock start in its own zone. */
export interface SessionDraft {
  key: string;
  id?: string;
  title: string;
  /** "YYYY-MM-DDTHH:mm" in `timeZone`. */
  startsWall: string;
  durationMinutes: number;
  timeZone: string;
  joinUrl: string;
  passcode: string;
  /** Our own live room, or a meeting link (Zoom, Meet…). */
  delivery: WorkshopSessionDelivery;
  /** Live seats for this session; "" = the school default. */
  liveSeatCap: string;
  /** How watchers get the class. */
  liveStreamMode: LiveStreamMode;
  /** Keep a replay: "yes" | "no". */
  liveRecord: "yes" | "no";
  state?: WorkshopSessionAdmin["state"];
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

/** Tomorrow 7 PM in the zone, as a wall value. */
function defaultStartWall(timeZone: string, after?: SessionDraft): string {
  if (after?.startsWall) {
    const previous = wallValueToInstant(after.startsWall, after.timeZone);
    if (previous) {
      const next = new Date(previous.getTime() + 24 * 60 * 60 * 1000);
      return instantToWallValue(next.toISOString(), timeZone);
    }
  }
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const wall = instantToWallValue(tomorrow.toISOString(), timeZone);
  return `${wall.slice(0, 10)}T${pad(19)}:00`;
}

export function newSessionDraft(
  timeZone: string,
  after?: SessionDraft,
): SessionDraft {
  return {
    key: crypto.randomUUID(),
    title: "",
    startsWall: defaultStartWall(timeZone, after),
    durationMinutes: after?.durationMinutes ?? 90,
    timeZone: after?.timeZone ?? timeZone,
    joinUrl: "",
    passcode: "",
    delivery: after?.delivery ?? "live",
    liveSeatCap: after?.liveSeatCap ?? "",
    liveStreamMode: after?.liveStreamMode ?? "low-delay",
    liveRecord: after?.liveRecord ?? "yes",
  };
}

export function sessionDraftFromAdmin(
  session: WorkshopSessionAdmin,
): SessionDraft {
  return {
    key: session.id,
    id: session.id,
    title: session.title ?? "",
    startsWall: instantToWallValue(session.startsAt, session.timeZone),
    durationMinutes: durationMinutes(session.startsAt, session.endsAt) || 90,
    timeZone: session.timeZone,
    joinUrl: session.joinUrl ?? "",
    passcode: session.passcode ?? "",
    delivery: session.delivery,
    liveSeatCap: session.liveSeatCap ? String(session.liveSeatCap) : "",
    liveStreamMode: session.liveStreamMode,
    liveRecord: session.liveRecord ? "yes" : "no",
    state: session.state,
  };
}

/** The instants a draft names, or null while its start is not a date. */
export function sessionDraftInstants(
  draft: SessionDraft,
): { startsAt: Date; endsAt: Date } | null {
  const startsAt = wallValueToInstant(draft.startsWall, draft.timeZone);
  if (!startsAt) return null;
  return {
    startsAt,
    endsAt: new Date(startsAt.getTime() + draft.durationMinutes * 60_000),
  };
}
