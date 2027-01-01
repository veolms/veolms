import { cacheTags, publishCacheInvalidation } from "@veolms/api-core";
import type { SessionLocation } from "../shared/request-location.ts";
import type { Executor } from "../shared/repository.types.ts";
import {
  revokeAllEditorTokensForUser,
  revokeEditorTokenRow,
} from "../editor-tokens/editor-token.repository.ts";
import {
  endAiConnections,
  takeConnectionTurn,
} from "../ai-connections/connection-turns.ts";
import { deleteSignedOutDevices } from "../../notifications/push/push-devices.repository.ts";
import {
  evictCachedSession,
  evictCachedUserSessions,
} from "../shared/session-auth-cache.ts";

// Every session mutation below evicts the process-local authentication
// cache so revocation / MFA state changes take effect immediately in this
// process no matter which feature performed the write (the MFA feature
// calls these functions directly, bypassing the session service). If a
// surrounding transaction later rolls back, the eviction was merely an
// unnecessary cache miss. A mutation committed on ANOTHER instance becomes
// visible there when the TTL expires — see session-auth-cache.ts.

export async function insertSession(
  database: Executor,
  input: {
    id: string;
    userId: string;
    tokenHash: string;
    ipAddress: string | null;
    userAgent: string | null;
    location?: SessionLocation | null;
    mfaVerified: boolean;
    expiresAt: Date;
    /** The editor token whose embedded page this login is for. */
    editorTokenId?: string | null;
  },
): Promise<void> {
  await database
    .insertInto("sessions")
    .values({
      id: input.id,
      user_id: input.userId,
      token_hash: input.tokenHash,
      ip_address: input.ipAddress,
      user_agent: input.userAgent,
      location_city: input.location?.city ?? null,
      location_region: input.location?.region ?? null,
      location_country: input.location?.country ?? null,
      mfa_verified: input.mfaVerified,
      active_sessions_verified_at: null,
      expires_at: input.expiresAt,
      editor_token_id: input.editorTokenId ?? null,
    })
    .execute();
}

export async function markSessionMfaVerified(
  database: Executor,
  sessionId: string,
): Promise<void> {
  await database
    .updateTable("sessions")
    .set({
      mfa_verified: true,
    })
    .where("id", "=", sessionId)
    .execute();
  evictCachedSession(sessionId);
}

export async function revokeSession(
  database: Executor,
  sessionId: string,
  now: Date = new Date(),
): Promise<void> {
  await database
    .updateTable("sessions")
    .set({ revoked_at: now })
    .where("id", "=", sessionId)
    .where("revoked_at", "is", null)
    .execute();
  evictCachedSession(sessionId);
}

export async function listRevokedSessionIds(
  database: Executor,
  sessionIds: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  const ids = [...new Set(sessionIds)];
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await database
      .selectFrom("sessions")
      .select("id")
      .where("id", "in", ids.slice(i, i + 1000))
      .where("revoked_at", "is not", null)
      .execute();
    for (const row of rows) found.push(row.id);
  }
  return found;
}

/**
 * Clears the account's cached sessions now, and once more in every process
 * when the caller's transaction commits: a session read again in between is
 * still live, and would be cached (and its live streams kept) as such.
 */
async function forgetSessionsOnCommit(
  database: Executor,
  userId: string,
): Promise<void> {
  evictCachedUserSessions(userId);
  await publishCacheInvalidation(database, [cacheTags.user(userId)]);
}

/**
 * Signed out everywhere includes the VS Code editor: its tokens go first, so
 * none can start an embedded page's login after the sessions are gone. The
 * connected AI apps end too.
 */
export async function deleteAllUserSessions(
  database: Executor,
  userId: string,
): Promise<void> {
  // First, as everything that takes it with the account's rows does.
  await takeConnectionTurn(database, userId);
  await revokeAllEditorTokensForUser(database, userId, new Date());
  await deleteSignedOutDevices(database, userId, null);
  await database.deleteFrom("sessions").where("user_id", "=", userId).execute();
  await endAiConnections(database, userId, new Date());
  await forgetSessionsOnCommit(database, userId);
}

/** Scoped by `user_id` so one user can never revoke another user's session. */
export async function revokeUserSession(
  database: Executor,
  userId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await database
    .updateTable("sessions")
    .set({ revoked_at: now })
    .where("id", "=", sessionId)
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  evictCachedSession(sessionId);
  return Number(result.numUpdatedRows) > 0;
}

/**
 * Every session of the user but `keepSessionId`; all of them without one.
 * The user's editor tokens and connected AI apps end too: neither is a device that can be kept.
 * The signed-out devices get no more pushes.
 */
export async function revokeOtherUserSessions(
  database: Executor,
  userId: string,
  keepSessionId: string | null,
  now: Date = new Date(),
): Promise<void> {
  await revokeAllEditorTokensForUser(database, userId, now);
  await database
    .updateTable("sessions")
    .set({ revoked_at: now })
    .where("user_id", "=", userId)
    .$if(keepSessionId !== null, (query) =>
      query.where("id", "!=", keepSessionId!),
    )
    .where("revoked_at", "is", null)
    .execute();
  await deleteSignedOutDevices(database, userId, keepSessionId);
  await endAiConnections(database, userId, now);
  await forgetSessionsOnCommit(database, userId);
}

export function listUserSessions(
  database: Executor,
  userId: string,
  now: Date = new Date(),
) {
  return database
    .selectFrom("sessions")
    .select([
      "id",
      "ip_address",
      "user_agent",
      "location_city",
      "location_region",
      "location_country",
      "last_used_at",
    ])
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .where("expires_at", ">", now)
    .orderBy("last_used_at", "desc")
    .execute();
}

/**
 * The addresses an account has been signed in from since `since`, ended
 * sessions included: where its owner is known to come from.
 */
export async function listSessionAddressesSince(
  database: Executor,
  userId: string,
  since: Date,
): Promise<string[]> {
  const rows = await database
    .selectFrom("sessions")
    .select("ip_address")
    .distinct()
    .where("user_id", "=", userId)
    .where("created_at", ">", since)
    .where("ip_address", "is not", null)
    .limit(200)
    .execute();
  return rows.flatMap((row) => (row.ip_address ? [row.ip_address] : []));
}

export type ActiveSession = NonNullable<
  Awaited<ReturnType<typeof findActiveSession>>
>;

export function findActiveSession(
  database: Executor,
  tokenHash: string,
  now: Date = new Date(),
) {
  return database
    .selectFrom("sessions")
    .select([
      "id",
      "user_id",
      "token_hash",
      "mfa_verified",
      "revoked_at",
      "expires_at",
      "last_used_at",
      "editor_token_id",
    ])
    .where("token_hash", "=", tokenHash)
    .where("expires_at", ">", now)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
}

export async function rotateSession(
  database: Executor,
  sessionId: string,
  input: {
    previousTokenHash: string;
    tokenHash: string;
    ipAddress: string | null;
    userAgent: string | null;
    location?: SessionLocation | null;
    mfaVerified: boolean;
    expiresAt: Date;
    now?: Date;
  },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const result = await database
    .updateTable("sessions")
    .set({
      token_hash: input.tokenHash,
      ip_address: input.ipAddress,
      user_agent: input.userAgent,
      location_city: input.location?.city ?? null,
      location_region: input.location?.region ?? null,
      location_country: input.location?.country ?? null,
      mfa_verified: input.mfaVerified,
      active_sessions_verified_at: null,
      expires_at: input.expiresAt,
      last_used_at: now,
    })
    .where("id", "=", sessionId)
    .where("token_hash", "=", input.previousTokenHash)
    .where("revoked_at", "is", null)
    .where("expires_at", ">", now)
    .executeTakeFirst();

  evictCachedSession(sessionId);
  return Number(result.numUpdatedRows) > 0;
}

export async function markActiveSessionsVerified(
  database: Executor,
  userId: string,
  sessionId: string,
  verifiedAt: Date,
): Promise<boolean> {
  const result = await database
    .updateTable("sessions")
    .set({
      active_sessions_verified_at: verifiedAt,
    })
    .where("id", "=", sessionId)
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .where("expires_at", ">", verifiedAt)
    .executeTakeFirst();
  evictCachedSession(sessionId);
  return Number(result.numUpdatedRows) > 0;
}

export async function hasActiveSessionsVerification(
  database: Executor,
  userId: string,
  sessionId: string,
  verifiedAfter: Date,
  now: Date,
): Promise<boolean> {
  const session = await database
    .selectFrom("sessions")
    .select("id")
    .where("id", "=", sessionId)
    .where("user_id", "=", userId)
    .where("active_sessions_verified_at", ">", verifiedAfter)
    .where("expires_at", ">", now)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  return session !== undefined;
}

export async function purgeOldSessions(
  database: Executor,
  cutoffDate: Date,
): Promise<number> {
  const result = await database
    .deleteFrom("sessions")
    .where((eb) =>
      eb.or([
        eb("revoked_at", "is not", null).and("revoked_at", "<", cutoffDate),
        eb("revoked_at", "is", null).and("expires_at", "<", cutoffDate),
      ]),
    )
    .executeTakeFirst();

  // Only sessions revoked or expired long ago are deleted, and neither is
  // ever served from the sign-in cache: nothing to clear.
  // Sign-ins that once waited on the device limit (none are added since
  // the limit signs the oldest device out instead) are kept no longer.
  await database
    .deleteFrom("pending_device_sign_ins")
    .where("expires_at", "<", cutoffDate)
    .execute();
  return Number(result.numDeletedRows);
}

/** Marks several sessions as used at `now`, in one statement. */
export async function touchSessions(
  database: Executor,
  sessionIds: readonly string[],
  now: Date,
): Promise<void> {
  if (sessionIds.length === 0) return;
  await database
    .updateTable("sessions")
    .set({ last_used_at: now })
    .where("id", "in", sessionIds)
    .where("last_used_at", "<", now)
    .execute();
}

/**
 * Signs the user out of the devices in use now that were used longest ago,
 * until `keep` are left; returns how many it signed out. A device is a
 * browser session (not signed out, not expired) or a VS Code editor token
 * (not signed out, not expired; its embedded pages are not extra devices).
 * Signing out a token also signs out its embedded pages.
 */
export async function revokeLeastRecentlyUsedSessions(
  database: Executor,
  userId: string,
  keep: number,
  now: Date = new Date(),
): Promise<number> {
  const [sessions, tokens] = await Promise.all([
    database
      .selectFrom("sessions")
      .select(["id", "last_used_at", "created_at"])
      .where("user_id", "=", userId)
      // An editor's embedded pages are not devices.
      .where("editor_token_id", "is", null)
      .where("revoked_at", "is", null)
      .where("expires_at", ">", now)
      .execute(),
    database
      .selectFrom("editor_tokens")
      .select(["id", "last_used_at", "created_at"])
      .where("user_id", "=", userId)
      .where("revoked_at", "is", null)
      .where("expires_at", ">", now)
      .execute(),
  ]);
  const devices = [
    ...sessions.map((row) => ({
      kind: "session" as const,
      id: row.id,
      used: row.last_used_at,
      created: row.created_at,
    })),
    ...tokens.map((row) => ({
      kind: "token" as const,
      id: row.id,
      used: row.last_used_at ?? row.created_at,
      created: row.created_at,
    })),
  ].sort(
    (a, b) =>
      b.used.getTime() - a.used.getTime() ||
      b.created.getTime() - a.created.getTime(),
  );

  const leaving = devices.slice(keep);
  if (leaving.length > 0) await forgetSessionsOnCommit(database, userId);
  for (const device of leaving) {
    if (device.kind === "session") {
      await revokeSession(database, device.id, now);
    } else {
      await revokeEditorTokenRow(database, userId, device.id, now);
    }
  }
  if (leaving.some((device) => device.kind === "token")) {
    evictCachedUserSessions(userId);
  }
  return leaving.length;
}

/**
 * Holds the user's row until the transaction ends, so two sign-ins of the
 * same person at once count their sessions one after the other, and a
 * sign-in and a change to the account do too. Returns the account as it is
 * under the lock.
 */
export async function lockUserForSignIn(database: Executor, userId: string) {
  return await database
    .selectFrom("users")
    .select(["id", "email", "phone_no", "is_deleted"])
    .where("id", "=", userId)
    .forUpdate()
    .executeTakeFirst();
}

/** Whether this login of the user is still signed in. */
export async function isSessionLive(
  database: Executor,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("sessions")
    .select("id")
    .where("id", "=", sessionId)
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .where("expires_at", ">", new Date())
    .executeTakeFirst();
  return row !== undefined;
}

/** Shape returned by listLivePlaybackClaims. */
export interface LivePlaybackClaim {
  id: string;
  user_agent: string | null;
  location_city: string | null;
  location_region: string | null;
  location_country: string | null;
  playing_lesson_id: string | null;
  lesson_title: string | null;
  playing_claimed_at: Date;
  playing_at: Date;
}

/**
 * All sessions for this user that have an active, non-stale playback claim.
 * "Active" means not revoked, not expired. "Non-stale" means `playing_at`
 * is more recent than `since`. Left-joined to `course_lessons` for the
 * lesson title (informational only).
 */
export async function listLivePlaybackClaims(
  database: Executor,
  userId: string,
  since: Date,
  now: Date = new Date(),
): Promise<LivePlaybackClaim[]> {
  const rows = await database
    .selectFrom("sessions")
    .leftJoin(
      "course_lessons",
      "course_lessons.id",
      "sessions.playing_lesson_id",
    )
    .select([
      "sessions.id",
      "sessions.user_agent",
      "sessions.location_city",
      "sessions.location_region",
      "sessions.location_country",
      "sessions.playing_lesson_id",
      "sessions.playing_claimed_at",
      "sessions.playing_at",
      "course_lessons.title as lesson_title",
    ])
    .where("sessions.user_id", "=", userId)
    .where("sessions.revoked_at", "is", null)
    .where("sessions.expires_at", ">", now)
    .where("sessions.playing_at", ">", since)
    .execute();

  // Filter out any rows where playing_claimed_at or playing_at is null
  // (type narrowing: the WHERE clause guarantees playing_at is not null,
  // but claimed_at could theoretically be null on very old data).
  return rows.filter(
    (r): r is LivePlaybackClaim =>
      r.playing_claimed_at !== null && r.playing_at !== null,
  );
}

/**
 * Records or updates this session's playback claim.
 * `claimedAt` is when play was pressed (used for "newest wins" ordering).
 * `at` is the current time (the heartbeat timestamp).
 */
export async function setPlaybackClaim(
  database: Executor,
  sessionId: string,
  claim: { lessonId: string; claimedAt: Date; at: Date },
): Promise<void> {
  await database
    .updateTable("sessions")
    .set({
      playing_lesson_id: claim.lessonId,
      playing_claimed_at: claim.claimedAt,
      playing_at: claim.at,
    })
    .where("id", "=", sessionId)
    .execute();
}

/**
 * Clears this session's playback claim. Called when:
 * - The batch is sent without `playing` (nothing is playing).
 * - This session lost the "newest wins" race and must not keep counting.
 */
export async function clearPlaybackClaim(
  database: Executor,
  sessionId: string,
): Promise<void> {
  await database
    .updateTable("sessions")
    .set({
      playing_lesson_id: null,
      playing_claimed_at: null,
      playing_at: null,
    })
    .where("id", "=", sessionId)
    .execute();
}

/** A login's token hash, to authenticate it by id (push action tokens). */
export async function findSessionTokenHash(
  database: Executor,
  sessionId: string,
): Promise<string | null> {
  const row = await database
    .selectFrom("sessions")
    .select("token_hash")
    .where("id", "=", sessionId)
    .executeTakeFirst();
  return row?.token_hash ?? null;
}
