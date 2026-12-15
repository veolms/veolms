import type { Executor } from "../shared/repository.types.ts";

export async function insertEditorToken(
  database: Executor,
  input: { userId: string; tokenHash: string; label: string },
): Promise<{ id: string }> {
  return database
    .insertInto("editor_tokens")
    .values({
      user_id: input.userId,
      token_hash: input.tokenHash,
      label: input.label,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
}

/** The live (not revoked) token with this hash, if any. */
export async function findLiveEditorToken(
  database: Executor,
  tokenHash: string,
): Promise<{ id: string; userId: string } | null> {
  const row = await database
    .selectFrom("editor_tokens")
    .select(["id", "user_id"])
    .where("token_hash", "=", tokenHash)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  return row ? { id: row.id, userId: row.user_id } : null;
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

export async function revokeEditorTokenRow(
  database: Executor,
  userId: string,
  id: string,
  at: Date,
): Promise<void> {
  await database
    .updateTable("editor_tokens")
    .set({ revoked_at: at })
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .execute();
}

export async function insertEmbedCode(
  database: Executor,
  input: { codeHash: string; userId: string; expiresAt: Date },
): Promise<void> {
  await database
    .insertInto("editor_embed_codes")
    .values({
      code_hash: input.codeHash,
      user_id: input.userId,
      expires_at: input.expiresAt,
    })
    .execute();
}

/**
 * Marks an unused, unexpired code used and returns its user. One statement,
 * so two racing exchanges cannot both win.
 */
export async function consumeEmbedCodeRow(
  database: Executor,
  codeHash: string,
  now: Date,
): Promise<string | null> {
  const row = await database
    .updateTable("editor_embed_codes")
    .set({ used_at: now })
    .where("code_hash", "=", codeHash)
    .where("used_at", "is", null)
    .where("expires_at", ">", now)
    .returning("user_id")
    .executeTakeFirst();
  return row?.user_id ?? null;
}
