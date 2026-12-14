import crypto from "node:crypto";

import { sql } from "kysely";
import type { Executor } from "../shared/repository.types.ts";

export function findUserByOauthAccountIncludingDeleted(
  database: Executor,
  provider: string,
  providerUserId: string,
) {
  return database
    .selectFrom("users")
    .innerJoin("oauth_accounts", "oauth_accounts.user_id", "users.id")
    .selectAll("users")
    .where("oauth_accounts.provider", "=", provider)
    .where("oauth_accounts.provider_user_id", "=", providerUserId)
    .executeTakeFirst();
}

export async function oauthAccountExists(
  database: Executor,
  provider: string,
  providerUserId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("oauth_accounts")
    .select("user_id")
    .where("provider", "=", provider)
    .where("provider_user_id", "=", providerUserId)
    .executeTakeFirst();

  return Boolean(row);
}

export async function insertOauthAccount(
  database: Executor,
  input: {
    id: string;
    userId: string;
    provider: string;
    providerUserId: string;
    providerEmail?: string | null;
  },
): Promise<void> {
  await database
    .insertInto("oauth_accounts")
    .values({
      id: input.id,
      user_id: input.userId,
      provider: input.provider,
      provider_user_id: input.providerUserId,
      provider_email: input.providerEmail ?? null,
      last_used_at: input.providerEmail ? new Date() : null,
    })
    .execute();
}

/** The provider account (its `sub`) this user has linked, if any. */
export async function findOauthSubForUser(
  database: Executor,
  userId: string,
  provider: string,
): Promise<string | null> {
  const row = await database
    .selectFrom("oauth_accounts")
    .select("provider_user_id")
    .where("user_id", "=", userId)
    .where("provider", "=", provider)
    .executeTakeFirst();
  return row?.provider_user_id ?? null;
}

export type OauthLinkOutcome = "linked" | "already_same_user" | "conflict";

/**
 * Links a provider account to a user unless either already has a link.
 * Two sign-ins racing to link both get an answer, never an error: the
 * insert does nothing on any unique conflict (the provider account is
 * someone's, or this user has one for the provider), and the rows that
 * stood in its way are read back to tell which. The same link made by the
 * other request is `already_same_user`; anything else is a `conflict`.
 */
export async function linkOauthAccountIfAbsent(
  database: Executor,
  input: {
    userId: string;
    provider: string;
    providerUserId: string;
    providerEmail: string;
  },
): Promise<OauthLinkOutcome> {
  const inserted = await database
    .insertInto("oauth_accounts")
    .values({
      id: crypto.randomUUID(),
      user_id: input.userId,
      provider: input.provider,
      provider_user_id: input.providerUserId,
      provider_email: input.providerEmail,
      last_used_at: new Date(),
    })
    .onConflict((conflict) => conflict.doNothing())
    .returning("id")
    .executeTakeFirst();
  if (inserted) return "linked";

  // Whoever holds this provider account, and whatever this user holds.
  const existing = await database
    .selectFrom("oauth_accounts")
    .select(["user_id", "provider_user_id"])
    .where("provider", "=", input.provider)
    .where((where) =>
      where.or([
        where("provider_user_id", "=", input.providerUserId),
        where("user_id", "=", input.userId),
      ]),
    )
    .execute();
  return existing.some(
    (row) =>
      row.user_id === input.userId &&
      row.provider_user_id === input.providerUserId,
  )
    ? "already_same_user"
    : "conflict";
}

/**
 * A sign-in with a linked provider account: remembers the address the
 * provider reports now (it may have changed there) and when it was used.
 * The account's own email is left as it is.
 */
export async function recordOauthSignIn(
  database: Executor,
  input: { provider: string; providerUserId: string; providerEmail: string },
): Promise<void> {
  const now = new Date();
  await database
    .updateTable("oauth_accounts")
    .set({
      provider_email: input.providerEmail,
      last_used_at: now,
      updated_at: now,
    })
    .where("provider", "=", input.provider)
    .where("provider_user_id", "=", input.providerUserId)
    .execute();
}

/** How long a held Google link waits for its email code. */
export const OAUTH_LINK_CHALLENGE_TTL_MS = 10 * 60 * 1_000;

/** Holds a provider link until the account's owner enters the code. */
export async function insertOauthLinkChallenge(
  database: Executor,
  input: {
    id: string;
    userId: string;
    provider: string;
    providerUserId: string;
    providerEmail: string;
    expiresAt: Date;
  },
): Promise<void> {
  await database
    .insertInto("oauth_link_challenges")
    .values({
      id: input.id,
      user_id: input.userId,
      provider: input.provider,
      provider_user_id: input.providerUserId,
      provider_email: input.providerEmail,
      expires_at: input.expiresAt,
      consumed_at: null,
    })
    .execute();
}

/**
 * A held link that can still be confirmed: not used and not run out.
 * `lock` holds the row until the transaction ends, so two confirmations of
 * one challenge take turns and the second finds it used.
 */
export function findOpenOauthLinkChallenge(
  database: Executor,
  id: string,
  now: Date,
  options: { lock?: boolean } = {},
) {
  const query = database
    .selectFrom("oauth_link_challenges")
    .select(["id", "user_id", "provider", "provider_user_id", "provider_email"])
    .where("id", "=", id)
    .where("consumed_at", "is", null)
    .where("expires_at", ">", now);
  return (options.lock ? query.forUpdate() : query).executeTakeFirst();
}

/** Marks a held link confirmed, so its code cannot confirm it again. */
export async function consumeOauthLinkChallenge(
  database: Executor,
  id: string,
  now: Date,
): Promise<void> {
  await database
    .updateTable("oauth_link_challenges")
    .set({ consumed_at: now })
    .where("id", "=", id)
    .where("consumed_at", "is", null)
    .execute();
}

/**
 * The account a held link is for, as it stands now, its row held until the
 * transaction ends: whether it can still be signed in to.
 */
export function lockOauthLinkAccount(database: Executor, userId: string) {
  return database
    .selectFrom("users")
    .select(["email", "email_verified_at", "is_deleted", "blocked_at"])
    .where("id", "=", userId)
    .forUpdate()
    .executeTakeFirst();
}

/** Records the account's email as proven, unless it was already. */
export async function markEmailVerifiedIfUnset(
  database: Executor,
  userId: string,
  verifiedAt: Date,
): Promise<void> {
  await database
    .updateTable("users")
    .set({ email_verified_at: verifiedAt, updated_at: verifiedAt })
    .where("id", "=", userId)
    .where("email_verified_at", "is", null)
    .execute();
}

/**
 * Inserts a new One Tap nonce and atomically cleans up all expired nonces.
 * Opportunistic inline housekeeping keeps the table small without a cron job.
 */
export async function insertOauthNonce(
  database: Executor,
  tokenHash: string,
  expiresAt: Date,
): Promise<void> {
  await sql`delete from oauth_nonces where expires_at < now()`.execute(
    database,
  );
  await database
    .insertInto("oauth_nonces")
    .values({ token_hash: tokenHash, expires_at: expiresAt, used_at: null })
    .execute();
}

/**
 * Atomically marks a nonce as consumed and returns true when it was valid.
 * Returns false when the nonce is unknown, already used, or expired.
 */
export async function consumeOauthNonce(
  database: Executor,
  tokenHash: string,
  now: Date,
): Promise<boolean> {
  const result = await database
    .updateTable("oauth_nonces")
    .set({ used_at: now })
    .where("token_hash", "=", tokenHash)
    .where("used_at", "is", null)
    .where("expires_at", ">", now)
    .returning("token_hash")
    .executeTakeFirst();
  return Boolean(result);
}

/** The provider accounts this user has linked, oldest first. */
export function listOauthAccountsForUser(database: Executor, userId: string) {
  return database
    .selectFrom("oauth_accounts")
    .select(["provider", "provider_email", "created_at"])
    .where("user_id", "=", userId)
    .orderBy("created_at", "asc")
    .execute();
}
