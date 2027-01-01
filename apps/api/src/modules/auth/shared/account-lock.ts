import { takeConnectionTurn } from "../ai-connections/connection-turns.ts";
import { closeContactChanges } from "../contact-change/contact-change.repository.ts";
import { retireCodesOfAccount } from "../otp/otp.repository.ts";
import {
  deleteAllUserSessions,
  lockUserForSignIn,
} from "../session/session.repository.ts";
import type { Executor } from "./repository.types.ts";

/**
 * Holds the account for the rest of the transaction: a sign-in at the same
 * moment either finishes first or finds the account as it was left.
 */
export async function lockAccount(transaction: Executor, userId: string) {
  // Before the account's row, as everything that takes both does.
  await takeConnectionTurn(transaction, userId);
  return await lockUserForSignIn(transaction, userId);
}

/** With the account held: every way in that is open or on its way ends. */
export async function endEverySignIn(
  transaction: Executor,
  account: { id: string; email: string | null; phone_no: string | null },
  now: Date,
): Promise<void> {
  await closeContactChanges(transaction, account.id, now);
  await retireCodesOfAccount(transaction, {
    userId: account.id,
    identifiers: [account.email, account.phone_no].filter(
      (value) => value !== null,
    ),
    now,
  });
  await deleteAllUserSessions(transaction, account.id);
}
