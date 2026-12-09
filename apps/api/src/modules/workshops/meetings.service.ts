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
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { displayAvatarUrl } from "../avatars/index.ts";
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
 */
export function createMeetingsService({
  database,
  getAdmin,
}: {
  database: Kysely<Database>;
  getAdmin: (workshopId: string) => Promise<WorkshopAdmin>;
}) {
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

  async function loadMeeting(meetingId: string) {
    const row = await repository.findWorkshopById(database, meetingId);
    if (!row || row.kind !== "meeting") {
      throw new AppError(404, "MEETING_NOT_FOUND", "Meeting not found.");
    }
    return row;
  }

  async function present(meetingId: string): Promise<Meeting> {
    const [workshop, invitees] = await Promise.all([
      getAdmin(meetingId),
      repository.listMeetingInvitees(database, meetingId),
    ]);
    const session = workshop.sessions[0];
    if (!session) {
      throw new AppError(404, "MEETING_NOT_FOUND", "Meeting not found.");
    }
    return {
      workshop,
      sessionId: session.id,
      joinPath: `/workshops/${workshop.slug}/live/${session.id}`,
      invitees: invitees.map((row) => ({
        userId: row.user_id,
        name: row.display_name ?? "Learner",
        avatarUrl: displayAvatarUrl(row.avatar_data_url),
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
    const row = await loadMeeting(meetingId);
    if (row.status === "cancelled") {
      throw new AppError(409, "MEETING_ENDED", "This meeting was cancelled.");
    }
    const sessions = await repository.listSessions(database, meetingId);
    const session = sessions[0];
    if (!session) return;
    const now = new Date();
    const startsNow = session.starts_at.getTime() <= now.getTime() + 60_000;
    const existing = await repository.listExistingUserIds(database, userIds);
    for (const userId of existing) {
      if (userId === row.host_user_id) continue;
      const current = await repository.findRegistration(
        database,
        meetingId,
        userId,
      );
      if (current && !current.cancelled_at) continue;
      await database.transaction().execute(async (trx) => {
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
        cover_media_id: null,
        cover_url: null,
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
    return await present(id);
  }

  async function update(
    meetingId: string,
    input: UpdateMeetingRequest,
  ): Promise<Meeting> {
    const row = await loadMeeting(meetingId);
    const now = new Date();
    if (input.title) {
      await repository.updateWorkshop(
        database,
        meetingId,
        { title: input.title.trim() },
        now,
      );
    }
    if (input.linkAccess && input.linkAccess !== row.link_access) {
      await repository.setMeetingFields(database, meetingId, {
        link_access: input.linkAccess,
      });
    }
    if (input.startsAt || input.durationMinutes) {
      const [session] = await repository.listSessions(database, meetingId);
      if (session) {
        const startsAt = input.startsAt
          ? new Date(input.startsAt)
          : session.starts_at;
        const minutes =
          input.durationMinutes ??
          Math.round(
            (session.ends_at.getTime() - session.starts_at.getTime()) / 60_000,
          );
        await repository.replaceSessions(
          database,
          meetingId,
          [
            {
              id: session.id,
              title: session.title,
              starts_at: startsAt,
              ends_at: new Date(startsAt.getTime() + minutes * 60_000),
              time_zone: session.time_zone,
              join_url_encrypted: null,
              passcode: null,
              delivery: "live",
              live_seat_cap: session.live_seat_cap,
              live_stream_mode: session.live_stream_mode,
              live_record: session.live_record,
            },
          ],
          now,
        );
      }
    }
    return await present(meetingId);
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
    get: async (meetingId: string) => {
      await loadMeeting(meetingId);
      return await present(meetingId);
    },
    update,
    invite: async (
      meetingId: string,
      userIds: readonly string[],
      inviterName: string,
      notify: MeetingNotify,
    ) => {
      await invite(meetingId, userIds, inviterName, notify);
      return await present(meetingId);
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
