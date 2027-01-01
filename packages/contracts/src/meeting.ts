import { z } from "zod";

import {
  meetingLinkAccessSchema,
  workshopAdminSchema,
  workshopTimeZoneSchema,
} from "./workshop.ts";

/**
 * Meetings: a live room the team opens in a few seconds, for the people
 * they invite (or anyone signed in with the link). Stored as a workshop of
 * kind "meeting" with one live session; never listed for learners.
 */

export const MEETING_MAX_INVITEES = 200;

/** Call seats a meeting may book (the host picks; 25 unless they change it). */
export const MEETING_MAX_SEATS = 300;
export const MEETING_DEFAULT_SEATS = 25;

/**
 * A meeting started "now" has no planned end: it runs until the host ends
 * it or the last person leaves. Its session is stored with this length, an
 * outer limit no scheduled session uses, and is shown without an end time.
 */
export const MEETING_OPEN_ENDED_MINUTES = 720;

/** Whether a session is an open-ended (started now) meeting. */
export function isOpenEndedSession(
  startsAt: string | Date,
  endsAt: string | Date,
): boolean {
  return (
    new Date(endsAt).getTime() - new Date(startsAt).getTime() ===
    MEETING_OPEN_ENDED_MINUTES * 60_000
  );
}

/** The end a calendar entry gets: an hour for an open-ended meeting. */
export function calendarEndsAt(startsAt: Date, endsAt: Date): Date;
export function calendarEndsAt(startsAt: string, endsAt: string): string;
export function calendarEndsAt(
  startsAt: string | Date,
  endsAt: string | Date,
): string | Date {
  if (!isOpenEndedSession(startsAt, endsAt)) return endsAt;
  const end = new Date(new Date(startsAt).getTime() + 60 * 60_000);
  return typeof startsAt === "string" ? end.toISOString() : end;
}

/**
 * How the people added hear of it: a calendar invitation by email (lands
 * in their calendar), a plain email with the link, or only in the app.
 */
export const meetingNotifySchema = z.enum(["calendar", "email", "app"]);
export type MeetingNotify = z.infer<typeof meetingNotifySchema>;

export const createMeetingRequestSchema = z.strictObject({
  /** Empty: "Meeting with <host>". */
  title: z.string().trim().max(160).optional(),
  /** Absent: starts now, and runs until it is ended (no duration). */
  startsAt: z.iso.datetime().optional(),
  /** For a scheduled meeting. */
  durationMinutes: z.number().int().min(15).max(480).default(60),
  timeZone: workshopTimeZoneSchema,
  linkAccess: meetingLinkAccessSchema.default("invited"),
  inviteeUserIds: z.array(z.uuid()).max(MEETING_MAX_INVITEES).default([]),
  seatCap: z
    .number()
    .int()
    .min(2)
    .max(MEETING_MAX_SEATS)
    .default(MEETING_DEFAULT_SEATS),
  notify: meetingNotifySchema.default("calendar"),
  /** Its own picture; without one the page makes a picture of the people. */
  coverMediaId: z.uuid().nullable().optional(),
  coverUrl: z.url().max(2048).nullable().optional(),
});
export type CreateMeetingRequest = z.input<typeof createMeetingRequestSchema>;

export const updateMeetingRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(160).optional(),
  startsAt: z.iso.datetime().optional(),
  durationMinutes: z.number().int().min(15).max(480).optional(),
  linkAccess: meetingLinkAccessSchema.optional(),
  /** Guests to take out; they are not told. */
  removeUserIds: z.array(z.uuid()).max(MEETING_MAX_INVITEES).optional(),
  /** Null: back to the default picture. */
  coverMediaId: z.uuid().nullable().optional(),
  coverUrl: z.url().max(2048).nullable().optional(),
});
export type UpdateMeetingRequest = z.infer<typeof updateMeetingRequestSchema>;

export const inviteMeetingRequestSchema = z.strictObject({
  userIds: z.array(z.uuid()).min(1).max(MEETING_MAX_INVITEES),
  notify: meetingNotifySchema.default("calendar"),
});
export type InviteMeetingRequest = z.input<typeof inviteMeetingRequestSchema>;

/** A meeting with what the share panel needs. */
export const meetingSchema = z.strictObject({
  workshop: workshopAdminSchema,
  sessionId: z.uuid(),
  /** The class page, relative to the site. */
  joinPath: z.string(),
  /** Whether the reader made it: only they change or cancel it. */
  canChange: z.boolean(),
  invitees: z.array(
    z.strictObject({
      userId: z.uuid(),
      name: z.string(),
      avatarUrl: z.string().nullable(),
      /** Only there for a reader who manages workshops. */
      email: z.string().nullable().optional(),
      /** Said "I'm not going": not told of a change or a cancellation. */
      declined: z.boolean(),
    }),
  ),
});
export type Meeting = z.infer<typeof meetingSchema>;

export const meetingPeopleQuerySchema = z.strictObject({
  search: z.string().trim().min(1).max(120),
});

/** People the team can invite: anyone with an account. */
export const meetingPersonSchema = z.strictObject({
  userId: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type MeetingPerson = z.infer<typeof meetingPersonSchema>;
export const meetingPeopleResponseSchema = z.strictObject({
  items: z.array(meetingPersonSchema),
});
export type MeetingPeopleResponse = z.infer<typeof meetingPeopleResponseSchema>;

/**
 * "Add classes and meetings to my calendar": null = not asked yet. Yes:
 * every class or meeting they are in arrives as a calendar invitation by
 * email, which Google, Outlook and Apple calendars add on their own.
 */
export const calendarConsentSchema = z.strictObject({
  autoAdd: z.boolean().nullable(),
});
export type CalendarConsent = z.infer<typeof calendarConsentSchema>;
export const setCalendarConsentRequestSchema = z.strictObject({
  autoAdd: z.boolean(),
});
