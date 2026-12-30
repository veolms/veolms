import { setTimeout as wait } from "node:timers/promises";

import type {
  LiveClientEvent,
  LiveJoinResponse,
  LiveLocks,
  LiveModerateRequest,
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
import {
  meetingCancelled,
  type WorkshopsService,
} from "../workshops/workshops.service.ts";
import {
  liveIdentity,
  liveUserId,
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
/** Piece length of the 'standard' stream (about 20 s behind the call). */
const STANDARD_SEGMENT_SECONDS = 6;
const REPLAY_PLAYLIST = "index.m3u8";

/** Who is on the live call (not viewers, not the Egress recorder). */
function isLiveSeat(participant: ParticipantInfo): boolean {
  if (participant.permission?.hidden) return false;
  if (participant.permission?.recorder) return false;
  return participant.permission?.canPublish === true;
}

/** Whose each participant is, one entry per device. */
function peopleOf(participants: readonly { identity: string }[]): string[] {
  return participants.map((participant) => liveUserId(participant.identity));
}

/** Nothing locked: learners on the call may use mic, camera and chat. */
const OPEN_LOCKS: LiveLocks = { microphone: true, camera: true, chat: true };

/** The locks kept in the room's metadata (set by the host). */
function locksIn(metadata: string | undefined): LiveLocks {
  try {
    const parsed = JSON.parse(metadata || "{}") as {
      locks?: Partial<Record<keyof LiveLocks, unknown>>;
    };
    const locks = parsed.locks ?? {};
    return {
      microphone: locks.microphone !== false,
      camera: locks.camera !== false,
      chat: locks.chat !== false,
      // Only when the host allowed it (or the room is a meeting).
      ...(typeof locks.screen === "boolean" ? { screen: locks.screen } : {}),
    };
  } catch {
    return OPEN_LOCKS;
  }
}

/** Learners whose mic a host turned off until the meeting ends. */
function micBlockedIn(metadata: string | undefined): Set<string> {
  try {
    const list = (JSON.parse(metadata || "{}") as { micBlocked?: unknown })
      .micBlocked;
    return new Set(
      Array.isArray(list)
        ? list.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

/** The role a participant joined with, from the metadata the API signed. */
function roleIn(participant: ParticipantInfo): LiveRole {
  try {
    const role = (
      JSON.parse(participant.metadata || "{}") as { role?: unknown }
    ).role;
    return role === "host" || role === "cohost" ? role : "participant";
  } catch {
    return "participant";
  }
}

/**
 * What someone may publish: hosts everything, learners as the locks allow,
 * and no mic for a learner the host blocked.
 */
function sourcesFor(
  role: LiveRole,
  onCall: boolean,
  locks: LiveLocks,
  micBlocked = false,
) {
  if (!onCall) return [];
  if (role !== "participant") {
    return [
      TrackSource.CAMERA,
      TrackSource.MICROPHONE,
      TrackSource.SCREEN_SHARE,
      TrackSource.SCREEN_SHARE_AUDIO,
    ];
  }
  return [
    ...(locks.camera ? [TrackSource.CAMERA] : []),
    ...(locks.microphone && !micBlocked ? [TrackSource.MICROPHONE] : []),
    ...(locks.screen === true
      ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
      : []),
  ];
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
  workshops: Pick<
    WorkshopsService,
    | "liveAccess"
    | "isCancelledMeeting"
    | "requireMeetingGuest"
    | "listCancelledMeetingRooms"
  >;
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
   * Every device this person has in the room (their plain id if none). The
   * host acts on these, so a list that cannot be read is an error: guessing
   * would miss their devices and could still look like it worked.
   */
  async function identitiesOf(
    node: LiveNode,
    room: string,
    userId: string,
  ): Promise<string[]> {
    let participants: ParticipantInfo[];
    try {
      participants = await node.rooms.listParticipants(room);
    } catch (error) {
      log.warn({ err: error, room }, "live: could not list participants");
      throw new AppError(
        503,
        "LIVE_SERVER_UNREACHABLE",
        "The live server did not answer. Try again.",
      );
    }
    const found = participants
      .map((participant) => participant.identity)
      .filter((identity) => liveUserId(identity) === userId);
    return found.length > 0 ? found : [liveIdentity(userId)];
  }

  /**
   * Live seats handed out in the last few seconds to people who haven't
   * reached the room yet. Without them, a hundred people pressing Join at
   * the start of a class all saw an empty call and all got a seat, however
   * low the cap. Per API server: with several servers behind the balancer,
   * a burst can overshoot by what the others hand out in the same seconds.
   */
  const SEAT_HOLD_MS = 20_000;
  const heldSeats = new Map<string, Map<string, number>>();
  function heldBy(room: string, inRoom: Set<string>, self: string): number {
    const held = heldSeats.get(room);
    if (!held) return 0;
    const now = Date.now();
    let count = 0;
    for (const [identity, at] of held) {
      if (now - at > SEAT_HOLD_MS || inRoom.has(identity)) {
        held.delete(identity);
      } else if (identity !== self) {
        count += 1;
      }
    }
    if (held.size === 0) heldSeats.delete(room);
    return count;
  }
  function holdSeat(room: string, identity: string): void {
    if (heldSeats.size > 200) {
      for (const [name, held] of heldSeats)
        if (held.size === 0) heldSeats.delete(name);
    }
    const held = heldSeats.get(room) ?? new Map<string, number>();
    held.set(identity, Date.now());
    heldSeats.set(room, held);
  }

  /**
   * Changes part of the room's metadata ({workshopId, sessionId, locks,
   * streamRun}) and keeps the rest. Everyone in the room sees the change.
   */
  // One change at a time per room (on this API server), so two quick
  // changes (two blocks, a block and a lock) don't overwrite each other.
  const metadataQueue = new Map<string, Promise<unknown>>();
  async function patchRoomMetadata(
    node: LiveNode,
    room: string,
    patch:
      | Record<string, unknown>
      | ((current: Record<string, unknown>) => Record<string, unknown>),
  ): Promise<void> {
    const previous = metadataQueue.get(room) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(async () => {
        const [info] = await node.rooms.listRooms([room]);
        let current: Record<string, unknown> = {};
        try {
          current = JSON.parse(info?.metadata || "{}") as Record<
            string,
            unknown
          >;
        } catch {
          current = {};
        }
        const change = typeof patch === "function" ? patch(current) : patch;
        await node.rooms.updateRoomMetadata(
          room,
          JSON.stringify({ ...current, ...change }),
        );
      });
    metadataQueue.set(room, run);
    try {
      await run;
    } finally {
      if (metadataQueue.get(room) === run) metadataQueue.delete(room);
    }
  }

  /**
   * Host: keep one learner's mic off until the meeting ends, or let them use
   * it again. Kept on the room, so it holds after they rejoin; their mic is
   * turned off now and LiveKit refuses a new one.
   */
  async function setMicBlock(
    node: LiveNode,
    room: string,
    sessionId: string,
    hostUserId: string,
    userId: string,
    block: boolean,
  ): Promise<{ affected: number }> {
    if (userId === hostUserId) {
      throw new AppError(400, "LIVE_BLOCK_SELF", "You can't block yourself.");
    }
    const [{ locks }, people] = await Promise.all([
      roomRules(node, room),
      listParticipants(node, room),
    ]);
    const devices = people.filter(
      (participant) => liveUserId(participant.identity) === userId,
    );
    if (devices.some((device) => roleIn(device) !== "participant")) {
      throw new AppError(
        400,
        "LIVE_BLOCK_HOST",
        "Hosts and co-hosts keep their microphone.",
      );
    }
    // Changed on the room's latest list, not the one read above.
    await patchRoomMetadata(node, room, (current) => {
      const list = new Set(
        Array.isArray(current.micBlocked)
          ? current.micBlocked.filter(
              (item): item is string => typeof item === "string",
            )
          : [],
      );
      if (block) list.add(userId);
      else list.delete(userId);
      return { micBlocked: [...list] };
    });
    let affected = 0;
    for (const person of devices.filter(isLiveSeat)) {
      await node.rooms
        .updateParticipant(room, person.identity, {
          permission: {
            canPublish: true,
            canSubscribe: true,
            canPublishData: true,
            hidden: false,
            canPublishSources: sourcesFor("participant", true, locks, block),
          },
        })
        .catch((error: unknown) =>
          log.warn({ err: error, room }, "live: mic permission not updated"),
        );
      if (block) {
        const mics = person.tracks.filter(
          (track) => track.source === TrackSource.MICROPHONE && !track.muted,
        );
        await Promise.allSettled(
          mics.map((track) =>
            node.rooms.mutePublishedTrack(
              room,
              person.identity,
              track.sid,
              true,
            ),
          ),
        );
      }
      affected = 1;
    }
    log.info(
      { sessionId, by: hostUserId, userId, block },
      block ? "live: mic blocked for the meeting" : "live: mic allowed again",
    );
    return { affected };
  }

  const streamStarts = new Map<string, number[]>();
  function mayRestartStream(sessionId: string): boolean {
    const now = Date.now();
    const recent = (streamStarts.get(sessionId) ?? []).filter(
      (at) => now - at < 5 * 60_000,
    );
    if (recent.length >= 4) {
      streamStarts.set(sessionId, recent);
      return false;
    }
    recent.push(now);
    streamStarts.set(sessionId, recent);
    if (streamStarts.size > 500) {
      for (const [key, times] of streamStarts) {
        if (times.every((at) => now - at >= 5 * 60_000)) {
          streamStarts.delete(key);
        }
      }
    }
    return true;
  }

  /**
   * Puts one learner on the call or to watching: their token's rights, their
   * attendance row, and the class stream when they now need it.
   */
  async function moveSeat(
    session: Session,
    targetUserId: string,
    seat: LiveSeat,
    by: string,
  ): Promise<void> {
    if (!session.live_room) return;
    const sessionId = session.id;
    const hostUserId = by;
    const node = nodeOf(session);
    const onCall = seat === "live";
    const room = session.live_room;
    const [{ locks, micBlocked }, profile, identities] = await Promise.all([
      roomRules(node, room),
      profileOf(targetUserId),
      identitiesOf(node, room, targetUserId),
    ]);
    // Every device is tried: one that fails must not leave the others moved
    // with no record of it, and no stream to watch.
    const results = await Promise.allSettled(
      identities.map((identity) =>
        node.rooms.updateParticipant(
          room,
          identity,
          JSON.stringify({
            role: "participant",
            seat,
            userId: targetUserId,
            ...(profile.avatar ? { avatar: profile.avatar } : {}),
          }),
          {
            canPublish: onCall,
            canSubscribe: onCall,
            canPublishData: true,
            hidden: !onCall,
            canPublishSources: sourcesFor(
              "participant",
              onCall,
              locks,
              micBlocked.has(targetUserId),
            ),
          },
        ),
      ),
    );
    const moved = identities.filter(
      (_, at) => results[at]!.status === "fulfilled",
    );
    const failure = results.find((result) => result.status === "rejected");
    if (moved.length > 0) {
      log.info(
        { sessionId, by: hostUserId, userId: targetUserId, seat },
        onCall ? "live: let onto the call" : "live: moved to watching",
      );
      // Stays already over get the decision too, so rejoining follows it
      // whichever device joined last. A device that failed to move does not.
      await database
        .updateTable("live_attendance")
        .set({ seat })
        .where("session_id", "=", sessionId)
        .where("user_id", "=", targetUserId)
        .$if(failure !== undefined, (query) =>
          query.where((eb) =>
            eb.or([eb("left_at", "is not", null), eb("identity", "in", moved)]),
          ),
        )
        .execute();
      // Watching needs the class stream: start it if nothing runs.
      if (!onCall && !session.live_record) {
        void oneAtATime(session.id, () =>
          ensureStream(session, node, { heal: true }),
        ).catch((error: unknown) =>
          log.warn({ err: error }, "live: stream check failed"),
        );
      }
    }
    if (failure) {
      log.warn(
        { err: failure.reason as unknown, targetUserId },
        "live: seat change failed",
      );
      throw new AppError(
        404,
        "LIVE_PARTICIPANT_NOT_FOUND",
        "That person is not in the class right now.",
      );
    }
  }

  /**
   * The host lowered the cap below who is on the call: learners move to
   * watching until it fits. Hosts never move. Those doing least move first:
   * not presenting, then camera and mic off, and among equals the last to
   * have joined. Returns how many moved.
   */
  async function fitSeatCap(session: Session, by: string): Promise<number> {
    if (session.live_state !== "live" || !session.live_room) return 0;
    const node = nodeOf(session);
    const onCall = (await listParticipants(node, session.live_room)).filter(
      isLiveSeat,
    );
    // One entry per person, with all their devices.
    const devicesByUser = new Map<string, ParticipantInfo[]>();
    for (const participant of onCall) {
      const userId = liveUserId(participant.identity);
      devicesByUser.set(userId, [
        ...(devicesByUser.get(userId) ?? []),
        participant,
      ]);
    }
    const over = devicesByUser.size - seatCapOf(session);
    if (over <= 0) return 0;
    const live = (participant: ParticipantInfo, source: TrackSource) =>
      participant.tracks.some(
        (track) => track.source === source && !track.muted,
      );
    const busy = (participant: ParticipantInfo) =>
      (live(participant, TrackSource.SCREEN_SHARE) ? 4 : 0) +
      (live(participant, TrackSource.CAMERA) ? 2 : 0) +
      (live(participant, TrackSource.MICROPHONE) ? 1 : 0);
    const learners = [...devicesByUser]
      .filter(([, devices]) =>
        devices.every((device) => roleIn(device) === "participant"),
      )
      .map(([userId, devices]) => ({
        userId,
        busy: Math.max(...devices.map(busy)),
        joinedAt: Math.min(...devices.map((device) => Number(device.joinedAt))),
      }))
      .sort(
        (a, b) =>
          a.busy - b.busy ||
          b.joinedAt - a.joinedAt ||
          a.userId.localeCompare(b.userId),
      )
      .slice(0, over);
    const results = await Promise.allSettled(
      learners.map(({ userId }) => moveSeat(session, userId, "viewer", by)),
    );
    const moved = results.filter(
      (result) => result.status === "fulfilled",
    ).length;
    log.info(
      { sessionId: session.id, by, moved, over },
      "live: seat cap lowered, moved learners to watching",
    );
    return moved;
  }

  /** The room's locks; open when the room can't be read. */
  async function roomLocks(node: LiveNode, room: string): Promise<LiveLocks> {
    return (await roomRules(node, room)).locks;
  }

  /** The room's locks and who may not use their mic; open when unreadable. */
  async function roomRules(
    node: LiveNode,
    room: string,
  ): Promise<{ locks: LiveLocks; micBlocked: Set<string> }> {
    try {
      const [info] = await node.rooms.listRooms([room]);
      return {
        locks: locksIn(info?.metadata),
        micBlocked: micBlockedIn(info?.metadata),
      };
    } catch (error) {
      log.warn({ err: error, room }, "live: could not read the room's locks");
      return { locks: OPEN_LOCKS, micBlocked: new Set() };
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

  /** The name and picture others see on the call. */
  async function profileOf(
    userId: string,
  ): Promise<{ name: string; avatar: string | null }> {
    const user = await database
      .selectFrom("users")
      .select(["display_name", "username", "avatar_data_url"])
      .where("id", "=", userId)
      .executeTakeFirst();
    const avatar = user?.avatar_data_url ?? null;
    return {
      name: user?.display_name || user?.username || "Learner",
      // Only a link (the CDN copy) travels in the token; an inline picture
      // would make every join message too big.
      avatar:
        avatar && avatar.startsWith("https://") && avatar.length <= 500
          ? avatar
          : null,
    };
  }

  async function tokenFor(
    node: LiveNode,
    room: string,
    userId: string,
    identity: string,
    role: LiveRole,
    seat: LiveSeat,
    locks: LiveLocks,
    micBlocked = false,
  ): Promise<string> {
    const profile = await profileOf(userId);
    const token = new AccessToken(node.apiKey, node.apiSecret, {
      identity,
      name: profile.name,
      ttl: config.tokenTtlSeconds,
      metadata: JSON.stringify({
        role,
        seat,
        userId,
        ...(profile.avatar ? { avatar: profile.avatar } : {}),
      }),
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
      canPublishSources: sourcesFor(role, onCall, locks, micBlocked),
    });
    return await token.toJwt();
  }

  async function closeAttendance(
    sessionId: string,
    identity: string,
  ): Promise<void> {
    // This device's earlier stay is over; the person's other devices stay.
    await database
      .updateTable("live_attendance")
      .set({ left_at: new Date() })
      .where("session_id", "=", sessionId)
      .where("identity", "=", identity)
      .where("left_at", "is", null)
      .execute();
  }

  async function openAttendance(
    sessionId: string,
    userId: string,
    identity: string,
    seat: LiveSeat,
    role: LiveRole,
  ): Promise<void> {
    await closeAttendance(sessionId, identity);
    await database
      .insertInto("live_attendance")
      .values({
        session_id: sessionId,
        user_id: userId,
        seat,
        role,
        identity,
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
  async function ensureStream(
    session: Session,
    node: LiveNode,
    options: { heal?: boolean } = {},
  ): Promise<void> {
    if (!session.live_room || !session.live_stream_prefix) return;
    // Without a replay the stream runs only while someone watches it: a
    // viewer joining starts it (see join), the last one leaving stops it.
    const now = Date.now();
    if (
      !options.heal &&
      now - (lastStreamCheck.get(session.id) ?? 0) < STREAM_CHECK_MS
    ) {
      return;
    }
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
    // A recorder that keeps failing must not start over and over by
    // itself (a host changing the settings always may).
    if (options.heal && !mayRestartStream(session.id)) {
      log.warn(
        { sessionId: session.id },
        "live: class stream not restarted, too many starts in 5 min",
      );
      return;
    }
    const egressId = await startStream(
      node,
      session.live_room,
      session.live_stream_prefix,
      session.live_stream_mode,
    );
    if (!egressId) return;
    await database
      .updateTable("workshop_sessions")
      .set({ live_egress_id: egressId })
      .where("id", "=", session.id)
      .where("live_state", "=", "live")
      .execute();
    log.info(
      { sessionId: session.id, egressId, mode: session.live_stream_mode },
      session.live_egress_id
        ? "live: class stream restarted"
        : "live: class stream started for a viewer",
    );
  }

  /** Stops the class stream (nobody watching, or the class settings changed). */
  async function stopStream(session: Session, node: LiveNode): Promise<void> {
    if (!session.live_egress_id) return;
    await node.egress
      .stopEgress(session.live_egress_id)
      .catch((error: unknown) => {
        // Already over (it gave up, or ended): nothing to stop.
        if ((error as { status?: number }).status === 412) return;
        log.warn({ err: error }, "live: stopping the class stream failed");
      });
    await database
      .updateTable("workshop_sessions")
      .set({ live_egress_id: null })
      .where("id", "=", session.id)
      .where("live_egress_id", "=", session.live_egress_id)
      .execute();
    lastStreamCheck.delete(session.id);
  }

  /**
   * Stream changes for one class run one after another on this API server,
   * so two quick clicks never start two streams.
   */
  const streamQueue = new Map<string, Promise<unknown>>();
  function oneAtATime<T>(
    sessionId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const before = streamQueue.get(sessionId) ?? Promise.resolve();
    const next = before.catch(() => undefined).then(work);
    streamQueue.set(sessionId, next);
    void next
      .catch(() => undefined)
      .finally(() => {
        if (streamQueue.get(sessionId) === next) streamQueue.delete(sessionId);
      });
    return next;
  }

  /** Starts the Egress that writes the class stream (and replay) to storage. */
  async function startStream(
    node: LiveNode,
    room: string,
    prefix: string,
    mode: "low-delay" | "standard",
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
        segmentDuration:
          mode === "low-delay"
            ? config.segmentSeconds
            : STANDARD_SEGMENT_SECONDS,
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
      // Watchers' players start over on the new run's playlist.
      await patchRoomMetadata(node, room, { streamRun: Date.now() }).catch(
        (error: unknown) =>
          log.warn({ err: error, room }, "live: could not mark the stream run"),
      );
      return info.egressId;
    } catch (error) {
      log.error({ err: error, room }, "live: class stream did not start");
      return null;
    }
  }

  async function status(session: Session): Promise<LiveRoomStatus> {
    let liveSeatsUsed = 0;
    let viewers = 0;
    let locks = OPEN_LOCKS;
    const node = nodes.get(session.live_node);
    if (session.live_state === "live" && node && session.live_room) {
      const [participants, roomLocksNow] = await Promise.all([
        listParticipants(node, session.live_room),
        roomLocks(node, session.live_room),
      ]);
      locks = roomLocksNow;
      const onCall = new Set(peopleOf(participants.filter(isLiveSeat)));
      liveSeatsUsed = onCall.size;
      viewers = new Set(
        peopleOf(
          participants.filter(
            (participant) => !participant.permission?.recorder,
          ),
        ).filter((userId) => !onCall.has(userId)),
      ).size;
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
      locks,
      streamMode: session.live_stream_mode,
      record: session.live_record,
    };
  }

  async function reload(sessionId: string): Promise<Session> {
    return (await database
      .selectFrom("workshop_sessions")
      .selectAll()
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow()) as Session;
  }

  /**
   * LiveKit makes a room afresh, without its settings, when everyone left
   * for a moment; a meeting then gets screen sharing back on the next join.
   */
  async function meetingScreenOn(session: Session): Promise<void> {
    const node = nodes.get(session.live_node);
    if (!node || !session.live_room) return;
    try {
      const [info] = await node.rooms.listRooms([session.live_room]);
      const parsed = JSON.parse(info?.metadata || "{}") as {
        locks?: { screen?: unknown };
      };
      if (parsed.locks && typeof parsed.locks.screen === "boolean") return;
      await patchRoomMetadata(node, session.live_room, {
        workshopId: session.workshop_id,
        sessionId: session.id,
        locks: { ...locksIn(info?.metadata), screen: true },
      });
    } catch (error) {
      log.warn(
        { err: error, room: session.live_room },
        "live: meeting settings",
      );
    }
  }

  /** Closes a cancelled meeting's room, whatever we last noted about it. */
  async function closeRoom(sessionId: string): Promise<void> {
    await finish(await reload(sessionId), { cancelled: true });
  }

  /**
   * Refuses a join that was let in just before its meeting was cancelled,
   * and closes the room it may have opened. Asked after the room is noted
   * as live: then either this sees the cancellation, or the cancellation
   * sees the room. Neither has to hold a lock while LiveKit answers.
   */
  async function stopIfCancelled(
    workshopId: string,
    sessionId: string,
  ): Promise<void> {
    if (!(await workshops.isCancelledMeeting(workshopId))) return;
    await closeRoom(sessionId);
    throw meetingCancelled();
  }

  /** Opens the session's room and its stream. Idempotent while live. */
  async function openRoom(
    workshopId: string,
    sessionId: string,
    session: Session,
    /** A meeting: everyone on the call may share their screen. */
    meeting: boolean,
  ): Promise<Session> {
    if (nodes.list().length === 0) throw liveOff();
    if (session.live_state === "live") return session;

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
      metadata: JSON.stringify({
        workshopId,
        sessionId,
        locks: meeting ? { ...OPEN_LOCKS, screen: true } : OPEN_LOCKS,
      }),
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
    await stopIfCancelled(workshopId, sessionId);
    const egressId = session.live_record
      ? await startStream(node, room, prefix, session.live_stream_mode)
      : null;
    if (egressId) {
      await database
        .updateTable("workshop_sessions")
        .set({ live_egress_id: egressId })
        .where("id", "=", sessionId)
        .execute();
    }
    log.info(
      {
        sessionId,
        node: node.id,
        egressId,
        mode: session.live_stream_mode,
        record: session.live_record,
      },
      "live: class started",
    );
    return await reload(sessionId);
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
      return await status(
        await openRoom(workshopId, sessionId, session, false),
      );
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
      options: { peek?: boolean; deviceId?: string } = {},
    ): Promise<LiveJoinResponse> {
      const startedAt = Date.now();
      const granted = await access(workshopId, sessionId, userId);
      const { workshop, role } = granted;
      let session = granted.session;
      // A meeting has no host gate: the first person to join opens it.
      const meeting = workshop.kind === "meeting";
      if (
        meeting &&
        !options.peek &&
        session.live_state !== "live" &&
        session.ends_at.getTime() > Date.now()
      ) {
        session = await openRoom(workshopId, sessionId, session, true);
      }
      if (meeting && !options.peek && session.live_state === "live") {
        await meetingScreenOn(session);
      }
      const base = {
        sessionId,
        role,
        seatCap: seatCapOf(session),
        startsAt: session.starts_at.toISOString(),
        endsAt: session.ends_at.toISOString(),
        title: session.title ?? workshop.title,
        meeting,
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
            session.live_state === "ended" && session.live_record
              ? streamFor(session.live_stream_prefix, REPLAY_PLAYLIST)
              : null,
          liveSeatsUsed: 0,
        };
      }
      // The seat count, the earlier-seat lookup and (on a real join) the
      // class stream check run side by side: joining waits for the slowest,
      // not for all three in turn.
      const [participants, hadSeat, , rules] = await Promise.all([
        (options.peek ? cachedParticipants : listParticipants)(
          node,
          session.live_room,
        ),
        // Someone who was on the call (let in by the host, or joined while
        // there was room) keeps the seat after a refresh or a dropped line.
        role === "participant"
          ? database
              .selectFrom("live_attendance")
              .select("seat")
              .where("session_id", "=", sessionId)
              .where("user_id", "=", userId)
              .orderBy("joined_at", "desc")
              .limit(1)
              .executeTakeFirst()
              .then((row) => row?.seat === "live")
          : false,
        options.peek || !session.live_record
          ? null
          : ensureStream(session as Session, node).catch((error: unknown) =>
              log.warn({ err: error }, "live: stream check failed"),
            ),
        options.peek
          ? { locks: OPEN_LOCKS, micBlocked: new Set<string>() }
          : roomRules(node, session.live_room),
      ]);
      const identity = liveIdentity(userId, options.deviceId);
      // From here to holding the seat there is no await: joins arriving
      // together are counted one after another, each seeing the last.
      // Seats are counted by person: a second device takes no extra one.
      const inRoom = new Set(
        peopleOf(participants.filter((participant) => isLiveSeat(participant))),
      );
      inRoom.delete(userId);
      const used = inRoom.size + heldBy(session.live_room, inRoom, userId);
      const seat: LiveSeat =
        role !== "participant" || hadSeat || used < seatCapOf(session)
          ? "live"
          : "viewer";
      if (!options.peek && seat === "live") {
        holdSeat(session.live_room, userId);
      }
      // No replay kept: the first viewer starts the stream.
      if (!options.peek && seat === "viewer" && !session.live_record) {
        void ensureStream(session as Session, node).catch((error: unknown) =>
          log.warn({ err: error }, "live: stream check failed"),
        );
      }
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
        openAttendance(sessionId, userId, identity, seat, role),
        tokenFor(
          node,
          session.live_room,
          userId,
          identity,
          role,
          seat,
          rules.locks,
          rules.micBlocked.has(userId),
        ),
      ]);
      if (meeting) await stopIfCancelled(workshopId, sessionId);
      // Taken off the guest list while joining: no token either.
      if (meeting && role === "participant") {
        try {
          await workshops.requireMeetingGuest(workshopId, userId);
        } catch (error) {
          await closeAttendance(sessionId, identity);
          throw error;
        }
      }
      // One line per join: with a full class, the log shows who got a
      // seat, who was sent to watch, and how long joining took.
      log.info(
        {
          sessionId,
          userId,
          role,
          seat,
          liveSeatsUsed: used,
          seatCap: seatCapOf(session),
          inRoom: participants.length,
          ms: Date.now() - startedAt,
        },
        seat === "live" ? "live: joined the call" : "live: joined as a viewer",
      );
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
      // A watcher is waiting and no stream runs (it never started, or the
      // recorder stopped): start it, so nobody waits on "starting…".
      if (
        session.live_state === "live" &&
        session.live_room &&
        !session.live_egress_id
      ) {
        const node = nodes.get(session.live_node);
        const needed =
          session.live_record ||
          (await database
            .selectFrom("live_attendance")
            .select("id")
            .where("session_id", "=", sessionId)
            .where("user_id", "=", userId)
            .where("seat", "=", "viewer")
            .where("left_at", "is", null)
            .executeTakeFirst()) !== undefined;
        if (node && needed) {
          void oneAtATime(session.id, () =>
            ensureStream(session as Session, node, { heal: true }),
          ).catch((error: unknown) =>
            log.warn({ err: error }, "live: stream check failed"),
          );
        }
      }
      const stream =
        session.live_state === "live" || session.live_record
          ? streamFor(
              session.live_stream_prefix,
              session.live_state === "live" ? LIVE_PLAYLIST : REPLAY_PLAYLIST,
            )
          : null;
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

    /**
     * Host: how watchers get the class and whether a replay is kept. A new
     * delay restarts a running stream at once (watchers reload on their
     * own); turning the replay off stops the stream while nobody watches.
     */
    async setStreamSettings(
      workshopId: string,
      sessionId: string,
      userId: string,
      change: { mode?: "low-delay" | "standard"; record?: boolean },
    ): Promise<LiveRoomStatus> {
      const { role } = await access(workshopId, sessionId, userId);
      requireHost(role);
      return await oneAtATime(sessionId, async () => {
        const session = await reload(sessionId);
        const mode = change.mode ?? session.live_stream_mode;
        const record = change.record ?? session.live_record;
        await database
          .updateTable("workshop_sessions")
          .set({
            live_stream_mode: mode,
            live_record: record,
            updated_at: new Date(),
          })
          .where("id", "=", sessionId)
          .execute();
        const next = await reload(sessionId);
        const node = nodes.get(session.live_node);
        if (session.live_state === "live" && node && session.live_room) {
          const viewers = (
            await listParticipants(node, session.live_room)
          ).some(
            (participant) =>
              !participant.permission?.recorder && !isLiveSeat(participant),
          );
          const restart = mode !== session.live_stream_mode;
          if (restart || (!record && !viewers)) await stopStream(next, node);
          if ((record || viewers) && (restart || !next.live_egress_id)) {
            lastStreamCheck.delete(sessionId);
            await ensureStream(await reload(sessionId), node);
          }
        }
        log.info(
          { sessionId, userId, mode, record, live: session.live_state },
          "live: stream settings changed",
        );
        return await status(await reload(sessionId));
      });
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
      const fresh = await reload(sessionId);
      await fitSeatCap(fresh, userId);
      return await status(fresh);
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
      await moveSeat(session as Session, targetUserId, seat, hostUserId);
      return await status(session);
    },

    /** Takes a closed account out of every class it is in, as far as it can. */
    async removeEverywhere(userId: string): Promise<void> {
      const live = await database
        .selectFrom("workshop_sessions")
        .select(["live_node", "live_room"])
        .where("live_state", "=", "live")
        .where("live_room", "is not", null)
        .execute();
      await Promise.all(
        live.map(async ({ live_node, live_room }) => {
          const node = nodes.get(live_node);
          if (!node || !live_room) return;
          // A server that is slow for a moment must not leave them inside.
          for (let attempt = 1; attempt <= 3; attempt += 1) {
            try {
              const inside = await identitiesOf(node, live_room, userId);
              // Every device is tried: one that fails must not keep others in.
              const results = await Promise.allSettled(
                inside.map((identity) =>
                  node.rooms.removeParticipant(live_room, identity),
                ),
              );
              const failed = results.find((r) => r.status === "rejected");
              if (!failed) return;
              throw failed.reason;
            } catch (error) {
              log.warn({ err: error, room: live_room }, "live: not removed");
              if (attempt < 3) await wait(attempt * 500);
            }
          }
        }),
      );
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
      const room = session.live_room;
      const identities = await identitiesOf(node, room, targetUserId);
      await Promise.all(
        identities.map((identity) =>
          node.rooms.removeParticipant(room, identity).catch(() => undefined),
        ),
      );
      log.info(
        { sessionId, by: hostUserId, userId: targetUserId },
        "live: removed from the class",
      );
      return await status(session);
    },

    /**
     * Host: turn off one person's mic or camera, or every learner's. LiveKit
     * mutes the track on their device; only they can turn it back on.
     */
    async moderate(
      workshopId: string,
      sessionId: string,
      hostUserId: string,
      request: LiveModerateRequest,
    ): Promise<{ affected: number }> {
      const { session, role } = await access(workshopId, sessionId, hostUserId);
      requireHost(role);
      if (session.live_state !== "live" || !session.live_room) {
        throw new AppError(409, "LIVE_NOT_RUNNING", "The class is not live.");
      }
      const node = nodeOf(session);
      const room = session.live_room;
      if (request.action === "block-mic" || request.action === "allow-mic") {
        return await setMicBlock(
          node,
          room,
          sessionId,
          hostUserId,
          request.userId!,
          request.action === "block-mic",
        );
      }
      const source =
        request.action === "mute" ? TrackSource.MICROPHONE : TrackSource.CAMERA;
      const target = request.userId ?? null;
      const people = (await listParticipants(node, room)).filter(
        (participant) => {
          const userId = liveUserId(participant.identity);
          return (
            userId !== hostUserId &&
            (target ? userId === target : roleIn(participant) === "participant")
          );
        },
      );
      if (target && people.length === 0) {
        throw new AppError(
          404,
          "LIVE_PARTICIPANT_NOT_FOUND",
          "That person is not in the class right now.",
        );
      }
      const tracks = people.flatMap((participant) =>
        participant.tracks
          .filter((track) => track.source === source && !track.muted)
          .map((track) => ({ identity: participant.identity, sid: track.sid })),
      );
      const results = await Promise.allSettled(
        tracks.map((track) =>
          node.rooms.mutePublishedTrack(room, track.identity, track.sid, true),
        ),
      );
      const failed = results.filter((result) => result.status === "rejected");
      // How many people, not devices: the host is told "Muted 3 people".
      const affected = new Set(
        peopleOf(
          tracks.filter((_, index) => results[index]?.status === "fulfilled"),
        ),
      ).size;
      log.info(
        {
          sessionId,
          by: hostUserId,
          action: request.action,
          userId: request.userId ?? "everyone",
          affected,
          failed: failed.length,
        },
        "live: host turned off devices",
      );
      return { affected };
    },

    /**
     * Host: what learners on the call may use. Kept on the room, applied to
     * everyone there now, and to whoever joins later through their token.
     */
    async setLocks(
      workshopId: string,
      sessionId: string,
      hostUserId: string,
      locks: LiveLocks,
    ): Promise<LiveRoomStatus> {
      const { session, role } = await access(workshopId, sessionId, hostUserId);
      requireHost(role);
      if (session.live_state !== "live" || !session.live_room) {
        throw new AppError(409, "LIVE_NOT_RUNNING", "The class is not live.");
      }
      const node = nodeOf(session);
      const room = session.live_room;
      await patchRoomMetadata(node, room, { workshopId, sessionId, locks });
      const [listed, { micBlocked }] = await Promise.all([
        listParticipants(node, room),
        roomRules(node, room),
      ]);
      const learners = listed.filter(
        (participant) =>
          isLiveSeat(participant) && roleIn(participant) === "participant",
      );
      // In small groups, so a class of hundreds doesn't flood LiveKit.
      let failed = 0;
      for (let index = 0; index < learners.length; index += 20) {
        const results = await Promise.allSettled(
          learners.slice(index, index + 20).map((participant) =>
            node.rooms.updateParticipant(room, participant.identity, {
              permission: {
                canPublish: true,
                canSubscribe: true,
                canPublishData: true,
                hidden: false,
                canPublishSources: sourcesFor(
                  "participant",
                  true,
                  locks,
                  micBlocked.has(liveUserId(participant.identity)),
                ),
              },
            }),
          ),
        );
        failed += results.filter(
          (result) => result.status === "rejected",
        ).length;
      }
      log.info(
        {
          sessionId,
          by: hostUserId,
          locks,
          learners: learners.length,
          failed,
        },
        "live: host changed what learners may use",
      );
      return await status(await reload(sessionId));
    },

    /**
     * What went wrong on someone's page (a device that wouldn't open, a
     * dropped line): written to the server log, nothing stored.
     */
    report(
      sessionId: string,
      userId: string,
      events: LiveClientEvent[],
      userAgent: string | undefined,
    ): { ok: true } {
      for (const event of events) {
        const fields = {
          sessionId,
          userId,
          kind: event.kind,
          detail: event.detail,
          ms: event.ms,
          userAgent: userAgent?.slice(0, 200),
        };
        if (
          event.kind === "reconnected" ||
          event.kind === "device-slow" ||
          event.kind === "stream-started" ||
          event.kind === "stream-recovered"
        ) {
          log.info(fields, "live: page reported");
        } else {
          log.warn(fields, "live: page reported a problem");
        }
      }
      return { ok: true };
    },

    /** Host: end the class for everyone; the stream becomes the replay. */
    async end(
      workshopId: string,
      sessionId: string,
      userId: string,
    ): Promise<LiveRoomStatus> {
      const { session, role, workshop } = await access(
        workshopId,
        sessionId,
        userId,
      );
      requireHost(role);
      // A meeting ended for everyone is over: its time ends now, so Join
      // can't open it again and every page shows it as ended. Before the
      // room closes, or a Join in between would open a new one.
      if (workshop.kind === "meeting") {
        const now = new Date();
        await database
          .updateTable("workshop_sessions")
          .set({ ends_at: now, updated_at: now })
          .where("id", "=", sessionId)
          .where("ends_at", ">", now)
          .execute();
      }
      await finish(session);
      return await status(await reload(sessionId));
    },

    closeRoom,

    /** Cancelled meetings whose room could not be closed at the time. */
    async closeCancelledRooms(): Promise<void> {
      if (nodes.list().length === 0) return;
      for (const sessionId of await workshops.listCancelledMeetingRooms()) {
        await closeRoom(sessionId);
      }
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
      // Recorder (Egress) events name their room only in egressInfo.
      const roomName = event.room?.name ?? event.egressInfo?.roomName;
      if (!roomName?.startsWith("ws-")) return { ok: true };
      const session = await database
        .selectFrom("workshop_sessions")
        .selectAll()
        .where("live_room", "=", roomName)
        .executeTakeFirst();
      if (!session) return { ok: true };

      if (event.event === "participant_left" && event.participant) {
        log.info(
          {
            sessionId: session.id,
            identity: event.participant.identity,
            inRoom: event.room?.numParticipants,
          },
          "live: left the room",
        );
        await database
          .updateTable("live_attendance")
          .set({ left_at: new Date() })
          .where("session_id", "=", session.id)
          .where("identity", "=", event.participant.identity)
          .where("left_at", "is", null)
          .execute();
        const node = nodes.get(session.live_node);
        if (
          !session.live_record &&
          session.live_egress_id &&
          session.live_state === "live" &&
          node &&
          !isLiveSeat(event.participant)
        ) {
          const watching = (await listParticipants(node, roomName)).some(
            (participant) =>
              !participant.permission?.recorder &&
              !isLiveSeat(participant) &&
              participant.identity !== event.participant!.identity,
          );
          if (!watching) {
            await oneAtATime(session.id, () =>
              stopStream(session as Session, node),
            );
            log.info(
              { sessionId: session.id },
              "live: nobody watching, class stream stopped",
            );
          }
        }
      } else if (event.event === "participant_joined") {
        const count = event.room?.numParticipants ?? 0;
        log.info(
          {
            sessionId: session.id,
            identity: event.participant?.identity,
            inRoom: count,
          },
          "live: entered the room",
        );
        if (count > session.live_peak_participants) {
          await database
            .updateTable("workshop_sessions")
            .set({ live_peak_participants: count })
            .where("id", "=", session.id)
            .execute();
        }
        // LiveKit opens a room again for anyone who still holds a token.
        if (await workshops.isCancelledMeeting(session.workshop_id)) {
          await closeRoom(session.id);
        }
      } else if (
        event.event === "egress_ended" &&
        session.live_state === "live" &&
        event.egressInfo?.egressId &&
        event.egressInfo.egressId === session.live_egress_id &&
        event.egressInfo.status !== EgressStatus.EGRESS_COMPLETE
      ) {
        const node = nodes.get(session.live_node);
        await database
          .updateTable("workshop_sessions")
          .set({ live_egress_id: null })
          .where("id", "=", session.id)
          .where("live_egress_id", "=", event.egressInfo.egressId)
          .execute();
        log.warn(
          {
            sessionId: session.id,
            egressId: event.egressInfo.egressId,
            error: event.egressInfo.error || null,
          },
          "live: class stream ended while the class runs",
        );
        // Needed when a replay is kept, or someone is watching.
        const watching =
          node &&
          (session.live_record ||
            (await listParticipants(node, roomName)).some(
              (participant) =>
                !participant.permission?.recorder && !isLiveSeat(participant),
            ));
        if (node && watching) {
          const fresh = await reload(session.id);
          if (fresh.live_state === "live" && !fresh.live_egress_id) {
            await oneAtATime(session.id, () =>
              ensureStream(fresh, node, { heal: true }),
            );
          }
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
    options: {
      roomGone?: boolean;
      /** The room must really be gone: tried again until LiveKit says so. */
      cancelled?: boolean;
    } = {},
  ): Promise<void> {
    // A cancelled meeting's room is closed again even when noted as ended.
    const reopened = options.cancelled && session.live_room;
    if (session.live_state !== "live" && !reopened) return;
    const node = nodes.get(session.live_node);
    if (node && session.live_egress_id) {
      await node.egress
        .stopEgress(session.live_egress_id)
        .catch((error: unknown) =>
          log.warn({ err: error }, "live: stopping the class stream failed"),
        );
    }
    if (node && session.live_room && !options.roomGone) {
      const closed = await node.rooms.deleteRoom(session.live_room).then(
        () => true,
        (error: unknown) => {
          // Everyone had left already.
          if ((error as { status?: number }).status === 404) return true;
          log.warn(
            { err: error, sessionId: session.id },
            "live: closing the room failed",
          );
          return false;
        },
      );
      // Noted as "live" (again, if an old token reopened it), so the next
      // Cancel or the reminder worker closes it.
      // An ordinary class is over for its teacher all the same.
      if (!closed && options.cancelled) {
        await database
          .updateTable("workshop_sessions")
          .set({ live_state: "live", updated_at: new Date() })
          .where("id", "=", session.id)
          .where("live_state", "!=", "live")
          .execute();
        return;
      }
    }
    const now = new Date();
    await database
      .updateTable("workshop_sessions")
      .set({
        live_state: "ended",
        live_ended_at: session.live_ended_at ?? now,
        updated_at: now,
      })
      .where("id", "=", session.id)
      .execute();
    await database
      .updateTable("live_attendance")
      .set({ left_at: now })
      .where("session_id", "=", session.id)
      .where("left_at", "is", null)
      .execute();
    if (!session.live_record && session.live_stream_prefix) {
      // No replay wanted: the stream pieces are not kept.
      await storage
        .deletePrefix(`${session.live_stream_prefix}/`)
        .catch((error: unknown) =>
          log.warn({ err: error }, "live: removing the stream pieces failed"),
        );
    }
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
