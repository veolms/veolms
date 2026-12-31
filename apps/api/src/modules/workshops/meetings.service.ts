import crypto from "node:crypto";

import {
  workshopSlugSchema,
  MEETING_OPEN_ENDED_MINUTES,
  type CreateMeetingRequest,
  type Meeting,
  type MeetingNotify,
  type MeetingPeopleResponse,
  type UpdateMeetingRequest,
  type WorkshopAdmin,
} from "@veolms/contracts";
import { createMeetingRequestSchema } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import { AppError } from "../../lib/errors.ts";
import { createAuthorizationService } from "../authorization/index.ts";
import { displayAvatarUrl } from "../avatars/index.ts";
import { sessionStateOf } from "./workshop-links.ts";
import { workshopSlugFromTitle } from "./workshop-rules.ts";
import { createRegistration } from "./workshop-orders.ts";
import * as repository from "./workshops.repository.ts";

/**
 * Meetings: a live room the team opens in a few seconds for the people
 * they invite. Each is a workshop of kind "meeting" with one live session,
 * already published (nothing to review), never listed for learners. The
 * invitees are its registrations; with an open link anyone signed in may
 * join too. Invitees get the usual "you're in" notice, worded as an
 * invitation, with the calendar invitation for those who said yes to it.
 * Only the person who made a meeting renames or moves it, takes guests out
 * or cancels it.
 */
export function createMeetingsService({
  database,
  getAdmin,
  closeRoom,
}: {
  database: Kysely<Database>;
  getAdmin: (workshopId: string) => Promise<WorkshopAdmin>;
  closeRoom: (sessionId: string) => Promise<void>;
}) {
  const outbox = createOutboxService();
  const authorization = createAuthorizationService(database);

  async function uniqueSlug(title: string): Promise<string> {
    const base = `meet-${workshopSlugFromTitle(title).slice(0, 40) || "room"}`
      .replace(/-+$/g, "")
      .replace(/^meet-meet/, "meet");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      // A short random tail: a meeting link should not be guessable.
      const candidate = `${base}-${crypto.randomBytes(4).toString("hex")}`;
      if (
        workshopSlugSchema.safeParse(candidate).success &&
        !(await repository.slugTaken(database, candidate))
      ) {
        return candidate;
      }
    }
    return `meet-${crypto.randomUUID()}`;
  }

  async function loadMeeting(
    meetingId: string,
    executor: DatabaseExecutor = database,
  ) {
    const row = await repository.findWorkshopById(executor, meetingId);
    if (!row || row.kind !== "meeting") {
      throw new AppError(404, "MEETING_NOT_FOUND", "Meeting not found.");
    }
    return row;
  }

  type MeetingRow = Awaited<ReturnType<typeof loadMeeting>>;

  const madeBy = (row: MeetingRow, userId: string) =>
    row.host_user_id === userId || row.created_by === userId;

  function assertMaker(row: MeetingRow, userId: string): void {
    if (!madeBy(row, userId)) {
      throw new AppError(
        403,
        "MEETING_NOT_YOURS",
        "Only the person who made this meeting can change or cancel it.",
      );
    }
  }

  const over = () =>
    new AppError(409, "MEETING_ENDED", "This meeting is over.");

  /** The person who was told of a meeting is told when it moves or goes. */
  function publishChange(
    trx: Parameters<typeof outbox.publish>[0],
    row: MeetingRow,
    change: "rescheduled" | "cancelled",
    next: { starts_at: Date; ends_at: Date; time_zone: string } | null,
    title: string,
    now: Date,
  ) {
    return outbox.publish(trx, {
      type: "workshop.updated",
      version: 1,
      dedupeKey: `workshop.updated:${row.id}:${change}:${now.getTime()}`,
      occurredAt: now,
      payload: {
        workshopId: row.id,
        workshopSlug: row.slug,
        workshopTitle: title,
        change,
        reason: null,
        refunding: false,
        startsAt: next ? next.starts_at.toISOString() : null,
        endsAt: next ? next.ends_at.toISOString() : null,
        timeZone: next?.time_zone ?? null,
        meeting: true,
      },
    });
  }

  async function present(
    meetingId: string,
    viewerId: string,
  ): Promise<Meeting> {
    const [row, workshop, invitees, manages] = await Promise.all([
      loadMeeting(meetingId),
      getAdmin(meetingId),
      repository.listMeetingInvitees(database, meetingId),
      // The right that searching people needs: who has it can look these up.
      authorization.check({ userId: viewerId, permission: "workshop.manage" }),
    ]);
    const session = workshop.sessions[0];
    if (!session) {
      throw new AppError(404, "MEETING_NOT_FOUND", "Meeting not found.");
    }
    return {
      workshop,
      sessionId: session.id,
      joinPath: `/workshops/${workshop.slug}/live/${session.id}`,
      canChange: madeBy(row, viewerId),
      invitees: invitees.map((invitee) => ({
        userId: invitee.user_id,
        name: invitee.display_name ?? "Learner",
        avatarUrl: displayAvatarUrl(invitee.avatar_data_url),
        ...(manages.allowed ? { email: invitee.email } : {}),
        declined: Boolean(invitee.declined_at),
      })),
    };
  }

  /** Adds people who are not in yet and tells each of them. */
  async function invite(
    meetingId: string,
    userIds: readonly string[],
    inviterName: string,
    notify: MeetingNotify,
  ): Promise<void> {
    const { host_user_id: hostUserId, status } = await loadMeeting(meetingId);
    const cancelled = () =>
      new AppError(409, "MEETING_ENDED", "This meeting was cancelled.");
    if (status === "cancelled") throw cancelled();
    const existing = await repository.listExistingUserIds(database, userIds);
    for (const userId of existing) {
      if (userId === hostUserId) continue;
      await database.transaction().execute(async (trx) => {
        // Cancelling and moving take the same lock: nobody is invited after
        // the cancellation went out, or to a time that is no longer true.
        if ((await repository.lockWorkshop(trx, meetingId)) === "cancelled") {
          throw cancelled();
        }
        const row = await loadMeeting(meetingId, trx);
        const [session] = await repository.listSessions(trx, meetingId);
        if (!session) return;
        const current = await repository.findRegistration(
          trx,
          meetingId,
          userId,
        );
        if (current && !current.cancelled_at) return;
        const now = new Date();
        const startsNow = session.starts_at.getTime() <= now.getTime() + 60_000;
        await createRegistration(trx, {
          workshop: row,
          userId,
          source: "admin",
          orderId: null,
          ...(current ? { existingId: current.id } : {}),
          meeting: { inviterName, sessionId: session.id, startsNow, notify },
          now,
        });
      });
    }
  }

  async function create(
    actor: { userId: string; name: string },
    input: CreateMeetingRequest,
  ): Promise<Meeting> {
    const request = createMeetingRequestSchema.parse(input);
    const now = new Date();
    const startsAt = request.startsAt ? new Date(request.startsAt) : now;
    if (startsAt.getTime() < now.getTime() - 5 * 60_000) {
      throw new AppError(400, "MEETING_IN_PAST", "Pick a time from now on.");
    }
    // Started now: no planned end; it runs until it is ended.
    const minutes = request.startsAt
      ? request.durationMinutes
      : MEETING_OPEN_ENDED_MINUTES;
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
    const title = request.title?.trim() || `Meeting with ${actor.name}`;
    const id = crypto.randomUUID();
    const slug = await uniqueSlug(title);
    await database.transaction().execute(async (trx) => {
      await repository.insertWorkshop(trx, {
        id,
        slug,
        title,
        summary: null,
        description: null,
        cover_media_id: request.coverMediaId ?? null,
        cover_url: request.coverUrl ?? null,
        host_user_id: actor.userId,
        course_id: null,
        price_minor: null,
        currency: "INR",
        capacity: null,
        resources: [],
        created_by: actor.userId,
      });
      await repository.setMeetingFields(trx, id, {
        kind: "meeting",
        link_access: request.linkAccess,
      });
      await repository.updateWorkshop(
        trx,
        id,
        { status: "published", published_at: now },
        now,
      );
      await repository.replaceSessions(
        trx,
        id,
        [
          {
            id: crypto.randomUUID(),
            title: null,
            starts_at: startsAt,
            ends_at: endsAt,
            time_zone: request.timeZone,
            join_url_encrypted: null,
            passcode: null,
            delivery: "live",
            // The size the host picked (25 unless changed), not the class
            // default: a meeting books only the call seats it needs.
            live_seat_cap: request.seatCap,
            live_stream_mode: "low-delay",
            // A meeting keeps no replay unless the host turns it on.
            live_record: false,
          },
        ],
        now,
      );
    });
    if (request.inviteeUserIds.length > 0) {
      await invite(id, request.inviteeUserIds, actor.name, request.notify);
    }
    return await present(id, actor.userId);
  }

  /**
   * One save: whatever changed is written together, and the guests who stay
   * are told once, and only when the time or the length changed.
   */
  async function update(
    meetingId: string,
    actorUserId: string,
    input: UpdateMeetingRequest,
  ): Promise<Meeting> {
    const { title, startsAt, durationMinutes, linkAccess } = input;
    const { coverMediaId, coverUrl } = input;
    const removeUserIds = input.removeUserIds ?? [];
    // Link access stays any staff member's; the rest is the maker's.
    const makersOnly = Boolean(
      title ||
      startsAt ||
      durationMinutes ||
      removeUserIds.length ||
      coverMediaId !== undefined ||
      coverUrl !== undefined,
    );
    await database.transaction().execute(async (trx) => {
      await repository.lockWorkshop(trx, meetingId);
      // After the wait for the lock: it may have started meanwhile.
      const now = new Date();
      const row = await loadMeeting(meetingId, trx);
      if (makersOnly) assertMaker(row, actorUserId);
      if (row.status === "cancelled") {
        throw new AppError(
          409,
          "MEETING_CANCELLED",
          "This meeting was cancelled.",
        );
      }
      const [session] = await repository.listSessions(trx, meetingId);
      if (!session) {
        throw new AppError(404, "MEETING_NOT_FOUND", "Meeting not found.");
      }
      const state = sessionStateOf(session, now);
      if (makersOnly && state === "ended") throw over();

      const start = startsAt ? new Date(startsAt) : session.starts_at;
      const length = durationMinutes
        ? durationMinutes * 60_000
        : session.ends_at.getTime() - session.starts_at.getTime();
      const end = new Date(start.getTime() + length);
      const newStart = start.getTime() !== session.starts_at.getTime();
      const moved = newStart || end.getTime() !== session.ends_at.getTime();
      if (moved && state === "live") {
        throw new AppError(
          409,
          "MEETING_STARTED",
          "This meeting has started, so its time can't change.",
        );
      }
      if (newStart && start.getTime() < now.getTime() - 60_000) {
        throw new AppError(400, "MEETING_IN_PAST", "Pick a time from now on.");
      }

      // Also moves updated_at on, the calendar entry's version.
      await repository.updateWorkshop(
        trx,
        meetingId,
        {
          ...(title ? { title: title.trim() } : {}),
          ...(coverMediaId !== undefined
            ? { cover_media_id: coverMediaId }
            : {}),
          ...(coverUrl !== undefined ? { cover_url: coverUrl } : {}),
        },
        now,
      );
      if (linkAccess && linkAccess !== row.link_access) {
        await repository.setMeetingFields(trx, meetingId, {
          link_access: linkAccess,
        });
      }
      for (const userId of removeUserIds) {
        await repository.cancelRegistration(trx, meetingId, userId, now);
      }
      if (!moved) return;
      const next = {
        id: session.id,
        title: session.title,
        starts_at: start,
        ends_at: end,
        time_zone: session.time_zone,
        join_url_encrypted: null,
        passcode: null,
        delivery: "live" as const,
        live_seat_cap: session.live_seat_cap,
        live_stream_mode: session.live_stream_mode,
        live_record: session.live_record,
      };
      await repository.replaceSessions(trx, meetingId, [next], now);
      await publishChange(
        trx,
        row,
        "rescheduled",
        next,
        title?.trim() || row.title,
        now,
      );
    });
    return await present(meetingId, actorUserId);
  }

  /** Cancels once, however often it is asked; a running room is closed. */
  async function cancel(
    meetingId: string,
    actorUserId: string,
  ): Promise<Meeting> {
    const now = new Date();
    const sessionId = await database.transaction().execute(async (trx) => {
      await repository.lockWorkshop(trx, meetingId);
      const row = await loadMeeting(meetingId, trx);
      assertMaker(row, actorUserId);
      const [session] = await repository.listSessions(trx, meetingId);
      if (row.status !== "cancelled") {
        if (session && sessionStateOf(session, now) === "ended") throw over();
        await repository.updateWorkshop(
          trx,
          meetingId,
          { status: "cancelled", cancelled_at: now },
          now,
        );
        await publishChange(trx, row, "cancelled", null, row.title, now);
      }
      return session?.id;
    });
    // After the commit: whoever opens it from now on finds it cancelled. A
    // room that can't be closed now is tried again by the reminder worker.
    if (sessionId) await closeRoom(sessionId);
    return await present(meetingId, actorUserId);
  }

  async function people(search: string): Promise<MeetingPeopleResponse> {
    const rows = await repository.searchPeople(database, search, 20);
    return {
      items: rows.map((row) => ({
        userId: row.id,
        name: row.display_name ?? row.username ?? row.email ?? "Member",
        email: row.email,
        avatarUrl: displayAvatarUrl(row.avatar_data_url),
      })),
    };
  }

  return {
    create,
    get: async (meetingId: string, viewerId: string) => {
      await loadMeeting(meetingId);
      return await present(meetingId, viewerId);
    },
    update,
    cancel,
    invite: async (
      meetingId: string,
      userIds: readonly string[],
      actor: { userId: string; name: string },
      notify: MeetingNotify,
    ) => {
      await invite(meetingId, userIds, actor.name, notify);
      return await present(meetingId, actor.userId);
    },
    people,
    calendarConsent: async (userId: string) => ({
      autoAdd: await repository.findCalendarConsent(database, userId),
    }),
    setCalendarConsent: async (userId: string, autoAdd: boolean) => {
      await repository.setCalendarConsent(database, userId, autoAdd);
      return { autoAdd };
    },
  };
}

export type MeetingsService = ReturnType<typeof createMeetingsService>;
