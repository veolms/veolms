import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import { audienceOf } from "./workshop-links.ts";
import * as repository from "./workshops.repository.ts";

/**
 * Everyone a workshop's notices and invitations go to: its audience (every
 * learner, its course's learners, or its buyers) plus anyone staff added,
 * less those who said they are not going. Each id once.
 */
export async function listWorkshopAudienceUserIds(
  database: DatabaseExecutor,
  workshopId: string,
  listCourseLearnerIds: (courseId: string) => Promise<string[]>,
  /** Who it was for before a change that also moved it: those are told. */
  before?: { courseId: string | null; priceMinor: number | null },
): Promise<string[]> {
  const found = await repository.findWorkshopAudienceInfo(database, workshopId);
  if (!found) return [];
  const info = before
    ? {
        ...found,
        course_id: before.courseId,
        price_minor: before.priceMinor,
      }
    : found;
  const audience = audienceOf(info);
  const [registrants, declined] = await Promise.all([
    repository.listActiveRegistrantUserIds(database, workshopId),
    repository.listDeclinedUserIds(database, workshopId),
  ]);
  const everyone = new Set(registrants);
  if (audience === "everyone") {
    for (const id of await repository.listAllLearnerUserIds(database)) {
      everyone.add(id);
    }
  } else if (audience === "course" && info.course_id) {
    for (const id of await listCourseLearnerIds(info.course_id)) {
      everyone.add(id);
    }
  }
  for (const id of declined) everyone.delete(id);
  return [...everyone];
}

/** Whether a queued reminder is still true: published, starting then. */
export async function isWorkshopReminderCurrent(
  database: DatabaseExecutor,
  reminder: { workshopId: string; sessionId: string; startsAt: string },
): Promise<boolean> {
  const [workshop, session] = await Promise.all([
    repository.findWorkshopById(database, reminder.workshopId),
    repository.findSession(database, reminder.workshopId, reminder.sessionId),
  ]);
  return (
    workshop?.status === "published" &&
    session?.starts_at.getTime() === Date.parse(reminder.startsAt)
  );
}

/**
 * Takes a reminder nobody was told out of the queue, so its start time is
 * reminded after all if it comes back. It stays, and the answer is false, when
 * it told someone, when its start time is back already, or when another worker
 * has it by now (see the lease in `outbox.repository.ts`).
 */
export async function forgetWorkshopReminder(
  database: DatabaseExecutor,
  claim: { eventId: string; lockedUntil: Date },
): Promise<boolean> {
  const result = await sql`
    delete from outbox_events o
    where o.id = ${claim.eventId}
      and o.event_type = 'workshop.reminder'
      and o.status = 'processing'
      and o.locked_until = ${claim.lockedUntil}
      and not exists (
        select 1 from notifications n where n.source_event_id = o.id
      )
      and not exists (
        select 1
        from workshop_sessions s
        join workshops w on w.id = s.workshop_id
        where s.id = (o.payload->>'sessionId')::uuid
          and w.status = 'published'
          and date_trunc('milliseconds', s.starts_at) =
            (o.payload->>'startsAt')::timestamptz
      )
  `.execute(database);
  return Number(result.numAffectedRows ?? 0) > 0;
}

/** Whether this is a meeting that was called off. */
export async function isCancelledMeeting(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<boolean> {
  return await repository.isCancelledMeeting(database, workshopId);
}

/** Every learner on the platform (see `listAllLearnerUserIds`). */
export async function listAllLearnerUserIds(
  database: DatabaseExecutor,
): Promise<string[]> {
  return await repository.listAllLearnerUserIds(database);
}
