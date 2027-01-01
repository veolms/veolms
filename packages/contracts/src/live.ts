import { z } from "zod";

import { liveSessionStateSchema, liveStreamModeSchema } from "./workshop.ts";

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

/**
 * Which of the person's browser tabs is joining. One person may be on the
 * call from several devices at once, so each gets its own place in the
 * room. Left out, the join takes the person's single place, replacing
 * whatever held it.
 */
export const liveJoinRequestSchema = z.strictObject({
  deviceId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,40}$/)
    .optional(),
});
export type LiveJoinRequest = z.infer<typeof liveJoinRequestSchema>;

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
  /** A meeting opens for whoever joins first; a class waits for its host. */
  meeting: z.boolean(),
});
export type LiveJoinResponse = z.infer<typeof liveJoinResponseSchema>;

/**
 * What learners on the call may do; hosts and co-hosts always can. Kept on
 * the room, so a learner who joins later gets the same rules.
 */
export const liveLocksSchema = z.strictObject({
  microphone: z.boolean(),
  camera: z.boolean(),
  chat: z.boolean(),
  /**
   * Learners may share their screen. Missing means no: off in a class
   * unless the host allows it, on in a meeting.
   */
  screen: z.boolean().optional(),
});
export type LiveLocks = z.infer<typeof liveLocksSchema>;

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
  locks: liveLocksSchema,
  streamMode: liveStreamModeSchema,
  /** A replay is kept; off: the stream runs only while someone watches. */
  record: z.boolean(),
});
export type LiveRoomStatus = z.infer<typeof liveRoomStatusSchema>;

export const liveSeatCapRequestSchema = z.strictObject({
  /** Live seats for this class; null goes back to the school default. */
  seatCap: z.number().int().min(1).max(1000).nullable(),
});
export type LiveSeatCapRequest = z.infer<typeof liveSeatCapRequestSchema>;

/** Host: how watchers get the class, and whether a replay is kept. */
export const liveStreamSettingsRequestSchema = z
  .strictObject({
    mode: liveStreamModeSchema.optional(),
    record: z.boolean().optional(),
  })
  .refine((body) => body.mode !== undefined || body.record !== undefined, {
    message: "Nothing to change",
  });
export type LiveStreamSettingsRequest = z.infer<
  typeof liveStreamSettingsRequestSchema
>;

/**
 * Host: turn off someone's mic or camera, or everyone's (learners only:
 * other hosts keep theirs). Only they can turn it back on.
 * `block-mic`: turn one learner's mic off and keep it off until the
 * meeting ends (they cannot turn it back on, also after rejoining);
 * `allow-mic` lifts that. Both need `userId`.
 */
export const liveModerateRequestSchema = z
  .strictObject({
    action: z.enum(["mute", "camera-off", "block-mic", "allow-mic"]),
    /** One person; everyone on the call when left out. */
    userId: z.uuid().optional(),
  })
  .refine(
    (request) =>
      (request.action !== "block-mic" && request.action !== "allow-mic") ||
      request.userId !== undefined,
    { message: "Choose who.", path: ["userId"] },
  );
export type LiveModerateRequest = z.infer<typeof liveModerateRequestSchema>;

export const liveModerateResponseSchema = z.strictObject({
  /** How many mics or cameras were turned off. */
  affected: z.number().int(),
});
export type LiveModerateResponse = z.infer<typeof liveModerateResponseSchema>;

/**
 * Things that went wrong (or slowly) on someone's page during a class,
 * sent in small batches so the server log shows what learners hit.
 */
export const liveClientEventKinds = [
  "join-failed",
  "connect-failed",
  "reconnecting",
  "reconnected",
  "rejoin",
  "disconnected",
  "device-failed",
  "device-slow",
  "publish-failed",
  "audio-blocked",
  // Watching the class stream (or the replay):
  /** The first picture showed; `ms` from opening the stream. */
  "stream-started",
  /** Opening the stream failed; it is tried again. */
  "stream-retry",
  /** A piece could not be fetched; `detail` has the code and HTTP status. */
  "stream-piece-retry",
  /** Pieces arrive again after retries. */
  "stream-recovered",
  /** The picture stood still while playing; `ms` how long. */
  "stream-stalled",
  /** The player gave up with an error. */
  "stream-error",
  /** The replay never came. */
  "stream-unavailable",
] as const;
export const liveClientEventsRequestSchema = z.strictObject({
  events: z
    .array(
      z.strictObject({
        kind: z.enum(liveClientEventKinds),
        detail: z.string().max(300).optional(),
        /** How long it took, when that is the point. */
        ms: z.number().int().min(0).max(600_000).optional(),
      }),
    )
    .min(1)
    .max(20),
});
export type LiveClientEventsRequest = z.infer<
  typeof liveClientEventsRequestSchema
>;
export type LiveClientEvent = LiveClientEventsRequest["events"][number];

export const liveParticipantParamsSchema = z.strictObject({
  workshopId: z.uuid(),
  sessionId: z.uuid(),
  userId: z.uuid(),
});
export type LiveParticipantParams = z.infer<typeof liveParticipantParamsSchema>;

/** Viewer stream token renewal. */
export const liveStreamTokenResponseSchema = liveStreamSchema;
