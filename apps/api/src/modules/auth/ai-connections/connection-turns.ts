/**
 * A person's AI connections are made and ended one after the other. Otherwise
 * one being made while they sign out everywhere, or take their second step
 * off, is not seen by that and goes on working.
 */
import type { FreshProof } from "@veolms/contracts";
import { sql } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import * as mfaRepository from "../mfa/mfa.repository.ts";
import { BACKUP_CODE_LENGTH } from "../shared/auth.constants.ts";
import type { Executor } from "../shared/repository.types.ts";
import * as repository from "./ai-connections.repository.ts";

/** Held for the rest of the transaction. */
export async function takeConnectionTurn(
  transaction: Executor,
  userId: string,
): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${`veolms:user-ai-connections:${userId}`}))`.execute(
    transaction,
  );
}

/**
 * Ends all of the person's connections. Whatever takes the right away (the
 * session, the factor) goes first: one made after this finds it gone.
 */
export async function endAiConnections(
  database: Executor,
  userId: string,
  now: Date,
): Promise<void> {
  // Outside a transaction this only waits for one that is being made.
  await takeConnectionTurn(database, userId);
  await repository.revokeConnections(database, userId, now);
}

/** Inside the transaction that saves a key or a sign-in code: the session and
 * the second step it was allowed with are still there. */
export async function assertStillAllowed(
  transaction: Executor,
  session: { userId: string; sessionId: string },
  proof: FreshProof,
): Promise<void> {
  const { userId, sessionId } = session;
  await takeConnectionTurn(transaction, userId);
  const live = await transaction
    .selectFrom("sessions")
    .select("id")
    .where("id", "=", sessionId)
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  const byApp =
    proof.kind === "code" && proof.code.length !== BACKUP_CODE_LENGTH;
  const factor =
    (proof.kind === "code" &&
      (await mfaRepository.isTotpEnabled(transaction, userId))) ||
    (!byApp &&
      (await mfaRepository.countUserPasskeys(transaction, userId)) > 0);
  if (!live || !factor)
    throw new AppError(
      401,
      "SESSION_EXPIRED",
      "You were signed out, or your second step was removed. Sign in and try again.",
    );
}
