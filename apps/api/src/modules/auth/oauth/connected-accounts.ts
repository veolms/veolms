import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { recordAuthEvent } from "../shared/auth-audit.ts";
import { listOauthAccountsForUser } from "./oauth.repository.ts";

/** A sign-in method linked to an account, as the account's owner sees it. */
export interface ConnectedAccount {
  provider: "google";
  /** The address the provider reported at the last sign-in. */
  email: string | null;
  linkedAt: Date;
}

/** The sign-in providers this account has linked (only Google is offered). */
export async function listConnectedAccounts(
  database: Kysely<Database>,
  userId: string,
): Promise<ConnectedAccount[]> {
  const rows = await listOauthAccountsForUser(database, userId);
  return rows
    .filter((row) => row.provider === "google")
    .map((row) => ({
      provider: "google" as const,
      email: row.provider_email,
      linkedAt: row.created_at,
    }));
}

/**
 * Removes a linked Google account, for its owner (`self`) or for staff
 * acting on a learner (`staff`). The row and its audit entry commit
 * together. Removing what is not there is not an error and leaves no audit
 * entry. Nothing is signed out: sessions and the account's own email and
 * passkeys stay as they were, so the person can still sign in, and a later
 * Google sign-in with a verified address links again.
 */
export async function removeConnectedAccount(
  database: Kysely<Database>,
  input: {
    userId: string;
    actorUserId: string;
    method: "self" | "staff";
    ip?: string | null;
  },
): Promise<void> {
  await database.transaction().execute(async (transaction) => {
    const removed = await transaction
      .deleteFrom("oauth_accounts")
      .where("user_id", "=", input.userId)
      .where("provider", "=", "google")
      .returning("id")
      .executeTakeFirst();
    if (!removed) return;
    await recordAuthEvent(transaction, {
      event: "link.removed",
      actorUserId: input.actorUserId,
      subjectUserId: input.userId,
      method: input.method,
      reason: "google",
      ip: input.ip ?? null,
    });
  });
}
