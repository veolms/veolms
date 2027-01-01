import type { Executor } from "../shared/repository.types.ts";

export type EditorCodePurpose = "handoff" | "embed";

export async function insertEditorToken(
  database: Executor,
  input: {
    userId: string;
    tokenHash: string;
    label: string;
    mfaVerified: boolean;
    expiresAt: Date;
  },
): Promise<{ id: string }> {
  return database
    .insertInto("editor_tokens")
    .values({
      user_id: input.userId,
      token_hash: input.tokenHash,
      label: input.label,
      mfa_verified: input.mfaVerified,
      expires_at: input.expiresAt,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
}

export interface LiveEditorToken {
  id: string;
  userId: string;
  mfaVerified: boolean;
  expiresAt: Date;
  /** Written at most every 15 minutes; null until first used. */
  lastUsedAt: Date | null;
}

const liveColumns = [
  "id",
  "user_id",
  "mfa_verified",
  "expires_at",
  "last_used_at",
] as const;

function present(row: {
  id: string;
  user_id: string;
  mfa_verified: boolean;
  expires_at: Date;
  last_used_at: Date | null;
}): LiveEditorToken {
  return {
    id: row.id,
    userId: row.user_id,
    mfaVerified: row.mfa_verified,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  };
}

/** The token with this hash, if it is not revoked and has not expired. */
export async function findLiveEditorToken(
  database: Executor,
  tokenHash: string,
  now: Date,
): Promise<LiveEditorToken | null> {
  const row = await database
    .selectFrom("editor_tokens")
    .select(liveColumns)
    .where("token_hash", "=", tokenHash)
    .where("revoked_at", "is", null)
    .where("expires_at", ">", now)
    .executeTakeFirst();
  return row ? present(row) : null;
}

/** The same, by id (an embed code names the token that made it). */
export async function findLiveEditorTokenById(
  database: Executor,
  id: string,
  now: Date,
): Promise<LiveEditorToken | null> {
  const row = await database
    .selectFrom("editor_tokens")
    .select(liveColumns)
    .where("id", "=", id)
    .where("revoked_at", "is", null)
    .where("expires_at", ">", now)
    .executeTakeFirst();
  return row ? present(row) : null;
}

export async function touchEditorToken(
  database: Executor,
  id: string,
  at: Date,
): Promise<void> {
  await database
    .updateTable("editor_tokens")
    .set({ last_used_at: at })
    .where("id", "=", id)
    .execute();
}

/**
 * Signs out one of the user's tokens and every login its embedded pages got.
 * Scoped by `user_id`: another user's id changes nothing.
 */
export async function revokeEditorTokenRow(
  database: Executor,
  userId: string,
  id: string,
  at: Date,
): Promise<void> {
  const revoked = await database
    .updateTable("editor_tokens")
    .set({ revoked_at: at })
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .returning("id")
    .executeTakeFirst();
  if (!revoked) return;
  await database
    .updateTable("sessions")
    .set({ revoked_at: at })
    .where("editor_token_id", "=", id)
    .where("revoked_at", "is", null)
    .execute();
}

/** Signs out the embedded pages' logins of one token. */
export async function revokeEmbedSessionsOfToken(
  database: Executor,
  tokenId: string,
  at: Date,
): Promise<void> {
  await database
    .updateTable("sessions")
    .set({ revoked_at: at })
    .where("editor_token_id", "=", tokenId)
    .where("revoked_at", "is", null)
    .execute();
}

/**
 * Signs out every token of the user (the user was signed out everywhere),
 * and drops the codes a new one could still be made with.
 */
export async function revokeAllEditorTokensForUser(
  database: Executor,
  userId: string,
  at: Date,
): Promise<void> {
  await database
    .updateTable("editor_tokens")
    .set({ revoked_at: at })
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .execute();
  await database
    .deleteFrom("editor_embed_codes")
    .where("user_id", "=", userId)
    .execute();
}

/** Whether a code is still on record, used or not: signing out drops it. */
export async function embedCodeExists(
  database: Executor,
  codeHash: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("editor_embed_codes")
    .select("user_id")
    .where("code_hash", "=", codeHash)
    .executeTakeFirst();
  return row !== undefined;
}

export async function insertEmbedCode(
  database: Executor,
  input: {
    codeHash: string;
    userId: string;
    purpose: EditorCodePurpose;
    mfaVerified: boolean;
    tokenId: string | null;
    expiresAt: Date;
  },
): Promise<void> {
  // Nothing else removes them: this person's expired codes go as a new one
  // is made.
  await database
    .deleteFrom("editor_embed_codes")
    .where("user_id", "=", input.userId)
    .where("expires_at", "<", new Date())
    .execute();
  await database
    .insertInto("editor_embed_codes")
    .values({
      code_hash: input.codeHash,
      user_id: input.userId,
      purpose: input.purpose,
      mfa_verified: input.mfaVerified,
      token_id: input.tokenId,
      expires_at: input.expiresAt,
    })
    .execute();
}

/**
 * Marks an unused, unexpired code of this purpose used and returns who it
 * is for. One statement, so two racing exchanges cannot both win. A code of
 * the other purpose is left alone.
 */
export async function consumeEmbedCodeRow(
  database: Executor,
  codeHash: string,
  purpose: EditorCodePurpose,
  now: Date,
): Promise<{
  userId: string;
  mfaVerified: boolean;
  tokenId: string | null;
} | null> {
  const row = await database
    .updateTable("editor_embed_codes")
    .set({ used_at: now })
    .where("code_hash", "=", codeHash)
    .where("purpose", "=", purpose)
    .where("used_at", "is", null)
    .where("expires_at", ">", now)
    .returning(["user_id", "mfa_verified", "token_id"])
    .executeTakeFirst();
  return row
    ? {
        userId: row.user_id,
        mfaVerified: row.mfa_verified,
        tokenId: row.token_id,
      }
    : null;
}
