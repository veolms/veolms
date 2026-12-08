import type {
  LiveJoinResponse,
  LiveRole,
  LiveRoomStatus,
  LiveSeat,
  LiveStream,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { S3StorageService } from "@veolms/storage";
import type { Kysely } from "kysely";
import {
  EgressStatus,
  EncodingOptionsPreset,
  S3Upload,
  SegmentedFileOutput,
  SegmentedFileProtocol,
  TrackSource,
  type ParticipantInfo,
  type WebhookEvent,
} from "livekit-server-sdk";
import { AccessToken } from "livekit-server-sdk";

import { AppError } from "../../lib/errors.ts";
import type { AuthorizationService } from "../authorization/authorization.service.ts";
import type { WorkshopsService } from "../workshops/workshops.service.ts";
import {
  liveIdentity,
  liveRoomName,
  pickLiveNode,
  type LiveNode,
  type createLiveNodes,
} from "./live-nodes.ts";

export interface LiveServiceConfig {
  defaultSeatCap: number;
  streamFolder: string;
  segmentSeconds: number;
  tokenTtlSeconds: number;
  /** Storage the Egress writes the class stream to (the media bucket). */
  streamStorage: {
    endpoint: string | undefined;
    region: string;
    bucket: string;
    accessKey: string | undefined;
    secret: string | undefined;
    forcePathStyle: boolean;
  };
}

interface Logger {
  info(object: unknown, message?: string): void;
  warn(object: unknown, message?: string): void;
  error(object: unknown, message?: string): void;
}

type Session = Awaited<ReturnType<WorkshopsService["liveAccess"]>>["session"];

const LIVE_PLAYLIST = "live.m3u8";
const REPLAY_PLAYLIST = "index.m3u8";

/** Who is on the live call (not viewers, not the Egress recorder). */
function isLiveSeat(participant: ParticipantInfo): boolean {
  if (participant.permission?.hidden) return false;
  if (participant.permission?.recorder) return false;
  return participant.permission?.canPublish === true;
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

/**
 * Live classes on our own LiveKit servers (live-classes/prd-v2/15).
 *
 * Seats: the API, not LiveKit, owns the cap (LiveKit's room limit cannot
 * change after the room is made). On join it counts who is on the call and
 * hands out a live seat while there is room, otherwise a viewer seat:
 * hidden, data only (chat, hand raise), watching the class stream.
 */
export function createLiveService(dependencies: {
  database: Kysely<Database>;
  nodes: ReturnType<typeof createLiveNodes>;
  workshops: Pick<WorkshopsService, "liveAccess">;
  authorization: AuthorizationService;
  storage: S3StorageService;
  config: LiveServiceConfig;
  logger: Logger;
}) {
  const { database, nodes, workshops, authorization, storage, config } =
    dependencies;
  const log = dependencies.logger;

  function liveOff(): AppError {
    return new AppError(
      503,
      "LIVE_NOT_CONFIGURED",
      "Live classes are not set up on this site yet.",
    );
  }

  async function isStaff(userId: string): Promise<boolean> {
    const decision = await authorization.check({
      userId,
      permission: "workshop.manage",
    });
    return decision.allowed;
  }

  async function access(workshopId: string, sessionId: string, userId: string) {
    const staff = await isStaff(userId);
    const result = await workshops.liveAccess(workshopId, sessionId, userId, {
      staff,
    });
    if (result.session.delivery !== "live") {
      throw new AppError(
        409,
        "LIVE_NOT_A_LIVE_SESSION",
        "This session uses a meeting link, not a live room.",
      );
    }
    const role: LiveRole = result.isHost
      ? "host"
      : staff
        ? "cohost"
        : "participant";
    return { ...result, role };
  }

  function requireHost(role: LiveRole): void {
    if (role === "participant") {
      throw new AppError(
        403,
        "LIVE_HOST_ONLY",
        "Only the host and co-hosts can do this.",
      );
    }
  }

  function seatCapOf(session: Session): number {
    return session.live_seat_cap ?? config.defaultSeatCap;
  }

  /** Live seats held by running classes on each node. */
  async function bookedSeats(): Promise<Map<string, number>> {
    const rows = await database
      .selectFrom("workshop_sessions")
      .select(["live_node", "live_seat_cap"])
      .where("live_state", "=", "live")
      .execute();
    const booked = new Map<string, number>();
    for (const row of rows) {
      if (!row.live_node) continue;
      booked.set(
        row.live_node,
        (booked.get(row.live_node) ?? 0) +
          (row.live_seat_cap ?? config.defaultSeatCap),
      );
    }
    return booked;
  }

  function nodeOf(session: Session): LiveNode {
    const node = nodes.get(session.live_node);
    if (!node) throw liveOff();
    return node;
  }

  async function listParticipants(
    node: LiveNode,
    room: string,
  ): Promise<ParticipantInfo[]> {
    try {
      return await node.rooms.listParticipants(room);
    } catch (error) {
      log.warn({ err: error, room }, "live: could not list participants");
      return [];
    }
  }

  /**
   * Seat counts for the waiting page, shared for 2 s per room: when a class
   * starts, hundreds of waiting pages ask at once and LiveKit gets one
   * request instead of hundreds. Joining always counts afresh.
   */
  const PEEK_CACHE_MS = 2000;
  const peekCache = new Map<
    string,
    { at: number; list: Promise<ParticipantInfo[]> }
  >();
  function cachedParticipants(
    node: LiveNode,
    room: string,
  ): Promise<ParticipantInfo[]> {
    const now = Date.now();
    const hit = peekCache.get(room);
    if (hit && now - hit.at < PEEK_CACHE_MS) return hit.list;
    if (peekCache.size > 500) {
      for (const [key, value] of peekCache) {
        if (now - value.at >= PEEK_CACHE_MS) peekCache.delete(key);
      }
    }
    const list = listParticipants(node, room);
    peekCache.set(room, { at: now, list });
    return list;
  }

  function streamFor(
    prefix: string | null,
    playlist: string,
  ): LiveStream | null {
    if (!prefix) return null;
    const ttl = storage.getCdnHlsTokenTtlSeconds();
    const expiry = Math.floor(Date.now() / 1000) + ttl;
    const token = storage.createCdnAccessToken(prefix, expiry);
    const url = storage.getCdnObjectUrl(
      `${prefix}/${playlist}`,
      token ?? undefined,
    );
    if (!url) return null;
    return {
      playlistUrl: url,
      token,
      expiresAt: token ? new Date(expiry * 1000).toISOString() : null,
    };
  }

  async function displayName(userId: string): Promise<string> {
    const user = await database
      .selectFrom("users")
      .select(["display_name", "username"])
      .where("id", "=", userId)
      .executeTakeFirst();
    return user?.display_name || user?.username || "Learner";
  }

  async function tokenFor(
    node: LiveNode,
    room: string,
    userId: string,
    role: LiveRole,
    seat: LiveSeat,
  ): Promise<string> {
    const token = new AccessToken(node.apiKey, node.apiSecret, {
      identity: liveIdentity(userId),
      name: await displayName(userId),
      ttl: config.tokenTtlSeconds,
      metadata: JSON.stringify({ role, seat, userId }),
    });
    const onCall = seat === "live";
    token.addGrant({
      room,
      roomJoin: true,
      canPublish: onCall,
      canSubscribe: onCall,
      canPublishData: true,
      hidden: !onCall,
      canUpdateOwnMetadata: false,
      roomAdmin: role !== "participant",
      canPublishSources: onCall
        ? role === "participant"
          ? [TrackSource.CAMERA, TrackSource.MICROPHONE]
          : [
              TrackSource.CAMERA,
              TrackSource.MICROPHONE,
              TrackSource.SCREEN_SHARE,
              TrackSource.SCREEN_SHARE_AUDIO,
            ]
        : [],
    });
    return await token.toJwt();
  }

  async function openAttendance(
    sessionId: string,
    userId: string,
    seat: LiveSeat,
    role: LiveRole,
  ): Promise<void> {
    await database
      .updateTable("live_attendance")
      .set({ left_at: new Date() })
      .where("session_id", "=", sessionId)
      .where("user_id", "=", userId)
      .where("left_at", "is", null)
      .execute();
    await database
      .insertInto("live_attendance")
      .values({
        session_id: sessionId,
        user_id: userId,
        seat,
        role,
        identity: liveIdentity(userId),
      })
      .execute();
  }

  const lastStreamCheck = new Map<string, number>();
  const STREAM_CHECK_MS = 15_000;

  /**
   * Keeps the class stream running. Egress gives up ("Start signal not
   * received") when nobody sends audio or video soon after it starts, as
   * when the host presses Start and turns the mic on a minute later. So
   * whenever someone joins, a stream that is not running is started again
   * (checked at most every 15 s per class, on this API server).
   */
  async function ensureStream(session: Session, node: LiveNode): Promise<void> {
    if (!session.live_room || !session.live_stream_prefix) return;
    const now = Date.now();
    if (now - (lastStreamCheck.get(session.id) ?? 0) < STREAM_CHECK_MS) return;
    lastStreamCheck.set(session.id, now);
    if (session.live_egress_id) {
      const running = await node.egress
        .listEgress({ egressId: session.live_egress_id })
        .then((list) =>
          list.some(
            (egress) =>
              egress.status === EgressStatus.EGRESS_STARTING ||
              egress.status === EgressStatus.EGRESS_ACTIVE,
          ),
        )
        .catch(() => true);
      if (running) return;
    }
    const egressId = await startStream(
      node,
      session.live_room,
      session.live_stream_prefix,
    );
    if (!egressId) return;
    await database
      .updateTable("workshop_sessions")
      .set({ live_egress_id: egressId })
      .where("id", "=", session.id)
      .where("live_state", "=", "live")
      .execute();
    log.info(
      { sessionId: session.id, egressId },
      "live: class stream restarted",
    );
  }

  /** Starts the Egress that writes the class stream (and replay) to storage. */
  async function startStream(
    node: LiveNode,
    room: string,
    prefix: string,
  ): Promise<string | null> {
    const s3 = config.streamStorage;
    if (!s3.accessKey || !s3.secret) {
      log.warn({ room }, "live: no storage keys, class stream not started");
      return null;
    }
    try {
      const output = new SegmentedFileOutput({
        protocol: SegmentedFileProtocol.HLS_PROTOCOL,
        // A fresh name per run, so a restarted stream never overwrites
        // pieces the playlists still list.
        filenamePrefix: `${prefix}/piece-${Date.now().toString(36)}`,
        playlistName: REPLAY_PLAYLIST,
        livePlaylistName: LIVE_PLAYLIST,
        segmentDuration: config.segmentSeconds,
        output: {
          case: "s3",
          value: new S3Upload({
            accessKey: s3.accessKey,
            secret: s3.secret,
            region: s3.region,
            endpoint: s3.endpoint ?? "",
            bucket: s3.bucket,
            forcePathStyle: s3.forcePathStyle,
          }),
        },
      });
      const info = await node.egress.startRoomCompositeEgress(room, output, {
        layout: "speaker",
        encodingOptions: EncodingOptionsPreset.H264_720P_30,
      });
      return info.egressId;
    } catch (error) {
      log.error({ err: error, room }, "live: class stream did not start");
      return null;
    }
  }

  async function status(session: Session): Promise<LiveRoomStatus> {
    let liveSeatsUsed = 0;
    let viewers = 0;
    const node = nodes.get(session.live_node);
    if (session.live_state === "live" && node && session.live_room) {
      for (const participant of await listParticipants(
        node,
        session.live_room,
      )) {
        if (participant.permission?.recorder) continue;
        if (isLiveSeat(participant)) liveSeatsUsed += 1;
        else viewers += 1;
      }
    }
    return {
      sessionId: session.id,
      state: session.live_state,
      node: session.live_node,
      seatCap: seatCapOf(session),
      liveSeatsUsed,
      viewers,
      streaming: session.live_egress_id !== null,
      startedAt: iso(session.live_started_at),
      endedAt: iso(session.live_ended_at),
    };
  }

  async function reload(sessionId: string): Promise<Session> {
    return (await database
      .selectFrom("workshop_sessions")
      .selectAll()
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow()) as Session;
  }

  return {
    /** Host: open the room, start the class stream. Idempotent while live. */
    async start(
      workshopId: string,
      sessionId: string,
      userId: string,
    ): Promise<LiveRoomStatus> {
      const { session, role } = await access(workshopId, sessionId, userId);
      requireHost(role);
      if (nodes.list().length === 0) throw liveOff();
      if (session.live_state === "live") return await status(session);

      const wanted = seatCapOf(session);
      const pick = pickLiveNode(nodes.list(), await bookedSeats(), wanted);
      if (!pick) {
        throw new AppError(
          503,
          "LIVE_NO_ROOM",
          "Every live server is full right now. Try again in a few minutes.",
        );
      }
      const node = nodes.get(pick.id)!;
      const room = liveRoomName(sessionId);
      await node.rooms.createRoom({
        name: room,
        emptyTimeout: 10 * 60,
        departureTimeout: 60,
        metadata: JSON.stringify({ workshopId, sessionId }),
      });
      const runId = Date.now().toString(36);
      const prefix = `${config.streamFolder}/${sessionId}/${runId}`;
      const now = new Date();
      await database
        .updateTable("workshop_sessions")
        .set({
          live_state: "live",
          live_node: node.id,
          live_room: room,
          live_started_at: now,
          live_ended_at: null,
          live_stream_prefix: prefix,
          live_egress_id: null,
          // A smaller cap when the server has fewer free seats.
          live_seat_cap:
            pick.seatCap < wanted ? pick.seatCap : session.live_seat_cap,
          updated_at: now,
        })
        .where("id", "=", sessionId)
        .execute();
      const egressId = await startStream(node, room, prefix);
      if (egressId) {
        await database
          .updateTable("workshop_sessions")
          .set({ live_egress_id: egressId })
          .where("id", "=", sessionId)
          .execute();
      }
      log.info({ sessionId, node: node.id, egressId }, "live: class started");
      return await status(await reload(sessionId));
    },

    /**
     * Anyone allowed in: a live seat while there is room, else a viewer
     * seat. With `peek`, only says what joining would give (the class page
     * before "Join now"): no token, nothing recorded.
     */
    async join(
      workshopId: string,
      sessionId: string,
      userId: string,
      options: { peek?: boolean } = {},
    ): Promise<LiveJoinResponse> {
      const { workshop, session, role } = await access(
        workshopId,
        sessionId,
        userId,
      );
      const base = {
        sessionId,
        role,
        seatCap: seatCapOf(session),
        startsAt: session.starts_at.toISOString(),
        endsAt: session.ends_at.toISOString(),
        title: session.title ?? workshop.title,
      };
      const node = nodes.get(session.live_node);
      if (session.live_state !== "live" || !node || !session.live_room) {
        return {
          ...base,
          state: session.live_state,
          seat: null,
          serverUrl: null,
          token: null,
          stream:
            session.live_state === "ended"
              ? streamFor(session.live_stream_prefix, REPLAY_PLAYLIST)
              : null,
          liveSeatsUsed: 0,
        };
      }
      // The seat count, the earlier-seat lookup and (on a real join) the
      // class stream check run side by side: joining waits for the slowest,
      // not for all three in turn.
      const [participants, hadSeat] = await Promise.all([
        (options.peek ? cachedParticipants : listParticipants)(
          node,
          session.live_room,
        ),
        // Someone who was on the call (let in by the host, or joined while
        // there was room) keeps the seat after a refresh or a dropped line.
        role === "participant"
          ? database
              .selectFrom("live_attendance")
              .select("id")
              .where("session_id", "=", sessionId)
              .where("user_id", "=", userId)
              .where("seat", "=", "live")
              .executeTakeFirst()
              .then((row) => row !== undefined)
          : false,
        options.peek
          ? null
          : ensureStream(session as Session, node).catch((error: unknown) =>
              log.warn({ err: error }, "live: stream check failed"),
            ),
      ]);
      const identity = liveIdentity(userId);
      const used = participants.filter(
        (participant) =>
          isLiveSeat(participant) && participant.identity !== identity,
      ).length;
      const seat: LiveSeat =
        role !== "participant" || hadSeat || used < seatCapOf(session)
          ? "live"
          : "viewer";
      if (options.peek) {
        // The address (no token) lets the page warm its connection to the
        // live server while the person is still in the lobby.
        return {
          ...base,
          state: "live",
          seat,
          serverUrl: node.wsUrl,
          token: null,
          stream: null,
          liveSeatsUsed: used,
        };
      }
      const [, token] = await Promise.all([
        openAttendance(sessionId, userId, seat, role),
        tokenFor(node, session.live_room, userId, role, seat),
      ]);
      return {
        ...base,
        state: "live",
        seat,
        serverUrl: node.wsUrl,
        token,
        stream: streamFor(session.live_stream_prefix, LIVE_PLAYLIST),
        liveSeatsUsed: used + (seat === "live" ? 1 : 0),
      };
    },

    /** A fresh token for the viewers' stream (or the replay). */
    async streamToken(
      workshopId: string,
      sessionId: string,
      userId: string,
    ): Promise<LiveStream> {
      const { session } = await access(workshopId, sessionId, userId);
      const stream = streamFor(
        session.live_stream_prefix,
        session.live_state === "live" ? LIVE_PLAYLIST : REPLAY_PLAYLIST,
      );
      if (!stream) {
        throw new AppError(404, "LIVE_NO_STREAM", "No class stream yet.");
      }
      return stream;
    },

    async status(
      workshopId: string,
      sessionId: string,
      userId: string,
    ): Promise<LiveRoomStatus> {
      const { session, role } = await access(workshopId, sessionId, userId);
      requireHost(role);
      return await status(session);
    },

    /** Host: change the live seat cap, even mid-class. Nobody is removed. */
    async setSeatCap(
      workshopId: string,
      sessionId: string,
      userId: string,
      seatCap: number | null,
    ): Promise<LiveRoomStatus> {
      const { role } = await access(workshopId, sessionId, userId);
      requireHost(role);
      await database
        .updateTable("workshop_sessions")
        .set({ live_seat_cap: seatCap, updated_at: new Date() })
        .where("id", "=", sessionId)
        .execute();
      return await status(await reload(sessionId));
    },

    /** Host: move a viewer onto the call (or back to watching). */
    async setSeat(
      workshopId: string,
      sessionId: string,
      hostUserId: string,
      targetUserId: string,
      seat: LiveSeat,
    ): Promise<LiveRoomStatus> {
      const { session, role } = await access(workshopId, sessionId, hostUserId);
      requireHost(role);
      if (session.live_state !== "live" || !session.live_room) {
        throw new AppError(409, "LIVE_NOT_RUNNING", "The class is not live.");
      }
      const node = nodeOf(session);
      const onCall = seat === "live";
      try {
        await node.rooms.updateParticipant(
          session.live_room,
          liveIdentity(targetUserId),
          JSON.stringify({ role: "participant", seat, userId: targetUserId }),
          {
            canPublish: onCall,
            canSubscribe: onCall,
            canPublishData: true,
            hidden: !onCall,
            canPublishSources: onCall
              ? [TrackSource.CAMERA, TrackSource.MICROPHONE]
              : [],
          },
        );
      } catch (error) {
        log.warn({ err: error, targetUserId }, "live: seat change failed");
        throw new AppError(
          404,
          "LIVE_PARTICIPANT_NOT_FOUND",
          "That person is not in the class right now.",
        );
      }
      await database
        .updateTable("live_attendance")
        .set({ seat })
        .where("session_id", "=", sessionId)
        .where("user_id", "=", targetUserId)
        .where("left_at", "is", null)
        .execute();
      return await status(session);
    },

    /** Host: remove someone from the class (they may join again unless banned later). */
    async remove(
      workshopId: string,
      sessionId: string,
      hostUserId: string,
      targetUserId: string,
    ): Promise<LiveRoomStatus> {
      const { session, role } = await access(workshopId, sessionId, hostUserId);
      requireHost(role);
      if (session.live_state !== "live" || !session.live_room) {
        throw new AppError(409, "LIVE_NOT_RUNNING", "The class is not live.");
      }
      const node = nodeOf(session);
      await node.rooms
        .removeParticipant(session.live_room, liveIdentity(targetUserId))
        .catch(() => undefined);
      return await status(session);
    },

    /** Host: end the class for everyone; the stream becomes the replay. */
    async end(
      workshopId: string,
      sessionId: string,
      userId: string,
    ): Promise<LiveRoomStatus> {
      const { session, role } = await access(workshopId, sessionId, userId);
      requireHost(role);
      await finish(session);
      return await status(await reload(sessionId));
    },

    /** LiveKit webhooks: attendance, peak, and rooms that closed by themselves. */
    async webhook(body: string, authorization: string | undefined) {
      const apiKey = apiKeyOf(authorization);
      const node = apiKey ? nodes.byApiKey(apiKey) : undefined;
      if (!node) {
        throw new AppError(401, "LIVE_WEBHOOK_UNKNOWN", "Unknown live server.");
      }
      let event: WebhookEvent;
      try {
        event = await node.webhooks.receive(body, authorization);
      } catch {
        throw new AppError(401, "LIVE_WEBHOOK_INVALID", "Invalid signature.");
      }
      const roomName = event.room?.name;
      if (!roomName?.startsWith("ws-")) return { ok: true };
      const session = await database
        .selectFrom("workshop_sessions")
        .selectAll()
        .where("live_room", "=", roomName)
        .executeTakeFirst();
      if (!session) return { ok: true };

      if (event.event === "participant_left" && event.participant) {
        await database
          .updateTable("live_attendance")
          .set({ left_at: new Date() })
          .where("session_id", "=", session.id)
          .where("identity", "=", event.participant.identity)
          .where("left_at", "is", null)
          .execute();
      } else if (event.event === "participant_joined") {
        const count = event.room?.numParticipants ?? 0;
        if (count > session.live_peak_participants) {
          await database
            .updateTable("workshop_sessions")
            .set({ live_peak_participants: count })
            .where("id", "=", session.id)
            .execute();
        }
      } else if (
        event.event === "room_finished" &&
        session.live_state === "live"
      ) {
        await finish(session as Session, { roomGone: true });
      }
      return { ok: true };
    },
  };

  async function finish(
    session: Session,
    options: { roomGone?: boolean } = {},
  ): Promise<void> {
    if (session.live_state !== "live") return;
    const node = nodes.get(session.live_node);
    if (node && session.live_egress_id) {
      await node.egress
        .stopEgress(session.live_egress_id)
        .catch((error: unknown) =>
          log.warn({ err: error }, "live: stopping the class stream failed"),
        );
    }
    if (node && session.live_room && !options.roomGone) {
      await node.rooms
        .deleteRoom(session.live_room)
        .catch((error: unknown) =>
          log.warn({ err: error }, "live: closing the room failed"),
        );
    }
    const now = new Date();
    await database
      .updateTable("workshop_sessions")
      .set({ live_state: "ended", live_ended_at: now, updated_at: now })
      .where("id", "=", session.id)
      .execute();
    await database
      .updateTable("live_attendance")
      .set({ left_at: now })
      .where("session_id", "=", session.id)
      .where("left_at", "is", null)
      .execute();
    log.info({ sessionId: session.id }, "live: class ended");
  }
}

/** The `iss` (API key) of a LiveKit webhook token, read without trusting it. */
function apiKeyOf(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const jwt = authorization.replace(/^Bearer\s+/i, "");
  const payload = jwt.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { iss?: unknown };
    return typeof claims.iss === "string" ? claims.iss : null;
  } catch {
    return null;
  }
}

export type LiveService = ReturnType<typeof createLiveService>;
