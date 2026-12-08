import { z } from "zod";

import { liveSessionStateSchema } from "./workshop.ts";

/**
 * Live classes in our own room (live-classes/prd-v2/15).
 *
 * A seat is "live" (on the call: camera, mic, screen share as allowed) or
 * "viewer" (watches the class stream a few seconds behind, may chat, raise
 * a hand and ask to join). The API hands out live seats up to the class's
 * seat cap; everyone after that is a viewer until a seat frees up or the
 * host lets them in.
 */
export const liveSeats = ["live", "viewer"] as const;
export const liveSeatSchema = z.enum(liveSeats);
export type LiveSeat = z.infer<typeof liveSeatSchema>;

export const liveRoles = ["host", "cohost", "participant"] as const;
export const liveRoleSchema = z.enum(liveRoles);
export type LiveRole = z.infer<typeof liveRoleSchema>;

/** The viewers' stream: an HLS playlist on the CDN and its folder token. */
export const liveStreamSchema = z.strictObject({
  playlistUrl: z.string(),
  /** Added to every piece request; renew before `expiresAt`. */
  token: z.string().nullable(),
  expiresAt: z.iso.datetime().nullable(),
});
export type LiveStream = z.infer<typeof liveStreamSchema>;

/** What the class page needs to show the room (or the waiting screen). */
export const liveJoinResponseSchema = z.strictObject({
  sessionId: z.uuid(),
  state: liveSessionStateSchema,
  role: liveRoleSchema,
  /** Null until the class is live. */
  seat: liveSeatSchema.nullable(),
  /**
   * LiveKit server address (once live, also when peeking, so the page can
   * warm its connection) and access token (only on a real join).
   */
  serverUrl: z.string().nullable(),
  token: z.string().nullable(),
  /** For viewers (and the waiting screen once live): the class stream. */
  stream: liveStreamSchema.nullable(),
  seatCap: z.number().int(),
  liveSeatsUsed: z.number().int(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  title: z.string(),
});
export type LiveJoinResponse = z.infer<typeof liveJoinResponseSchema>;

/** The host's view of a running class. */
export const liveRoomStatusSchema = z.strictObject({
  sessionId: z.uuid(),
  state: liveSessionStateSchema,
  node: z.string().nullable(),
  seatCap: z.number().int(),
  liveSeatsUsed: z.number().int(),
  viewers: z.number().int(),
  streaming: z.boolean(),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
});
export type LiveRoomStatus = z.infer<typeof liveRoomStatusSchema>;

export const liveSeatCapRequestSchema = z.strictObject({
  /** Live seats for this class; null goes back to the school default. */
  seatCap: z.number().int().min(1).max(1000).nullable(),
});
export type LiveSeatCapRequest = z.infer<typeof liveSeatCapRequestSchema>;

export const liveParticipantParamsSchema = z.strictObject({
  workshopId: z.uuid(),
  sessionId: z.uuid(),
  userId: z.uuid(),
});
export type LiveParticipantParams = z.infer<typeof liveParticipantParamsSchema>;

/** Viewer stream token renewal. */
export const liveStreamTokenResponseSchema = liveStreamSchema;
