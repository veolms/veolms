import type { Database, DatabaseExecutor, Json } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import {
  endEverySignIn,
  evictCachedUserSessions,
  lockAccount,
} from "../auth/index.ts";
import { lockBuyerCheckout } from "../commerce/orders/order.repository.ts";
import { findStudentByUsername } from "../students/students.repository.ts";
import { insertAuditEvent } from "../ta-accounts/index.ts";
import * as repository from "./account-closing.repository.ts";

/** The staff member closing an account, for the audit entry. */
export interface ClosingActor {
  id: string;
  ip: string | null;
  userAgent: string | null;
}

export function studentNotFound(): AppError {
  return new AppError(404, "STUDENT_NOT_FOUND", "This student was not found.");
}

function onTeam(): AppError {
  return new AppError(
    409,
    "ACCOUNT_ON_TEAM",
    "This person is on the team or has a TA account. Take that away under Team first.",
  );
}

/**
 * Holds everything that could add to the account while it is closed, in the
 * order the others take it: its payments, then its sign-ins. Refuses the
 * accounts that are never closed from here.
 */
export async function holdAccountToClose(
  trx: DatabaseExecutor,
  userId: string,
  actorId: string,
) {
  await lockBuyerCheckout(trx, userId);
  const account = await lockAccount(trx, userId);
  if (!account || repository.isOwnAccount(userId)) throw studentNotFound();
  if (userId === actorId) {
    throw new AppError(
      403,
      "ACCOUNT_IS_YOURS",
      "You can't close your own account.",
    );
  }
  // Admins too, so the last admin can never be closed.
  if (await repository.isOnTeam(trx, userId)) throw onTeam();
  return account;
}

export async function recordClosing(
  trx: DatabaseExecutor,
  actor: ClosingActor,
  event: {
    action: string;
    subjectUserId: string;
    details?: Record<string, Json>;
  },
): Promise<void> {
  await insertAuditEvent(trx, {
    ...event,
    actorUserId: actor.id,
    targetType: "user",
    targetId: event.subjectUserId,
    ipAddress: actor.ip,
    userAgent: actor.userAgent,
  });
}

export function createAccountClosingService({
  database,
  leaveLiveClasses,
}: {
  database: Kysely<Database>;
  /** Takes the person out of the live classes they are in now. */
  leaveLiveClasses: (userId: string) => Promise<void>;
}) {
  async function find(username: string) {
    const student = await findStudentByUsername(database, username, {
      closedToo: true,
    });
    if (!student) throw studentNotFound();
    return student;
  }

  /** Pressed twice is closed once. */
  async function deactivate(
    username: string,
    reason: string | undefined,
    actor: ClosingActor,
  ): Promise<void> {
    const { id } = await find(username);
    await database.transaction().execute(async (trx) => {
      const account = await holdAccountToClose(trx, id, actor.id);
      if (account.is_deleted) return;
      await repository.saveDeactivation(trx, {
        userId: id,
        staffId: actor.id,
        reason: reason || null,
      });
      await endEverySignIn(trx, account, new Date());
      await recordClosing(trx, actor, {
        action: "student.deactivated",
        subjectUserId: id,
      });
    });
    evictCachedUserSessions(id);
    await leaveLiveClasses(id);
  }

  /**
   * Opens the account again. Its courses were never touched, so it has what
   * it had, less what ended or was refunded meanwhile. It signs in anew.
   */
  async function restore(username: string, actor: ClosingActor): Promise<void> {
    const { id } = await find(username);
    await database.transaction().execute(async (trx) => {
      const account = await lockAccount(trx, id);
      if (!account) throw studentNotFound();
      if (!account.is_deleted) return;
      // Closed while on the team: opening it would give the role back.
      if (await repository.isOnTeam(trx, id)) throw onTeam();
      await repository.reopenAccount(trx, id);
      await recordClosing(trx, actor, {
        action: "student.restored",
        subjectUserId: id,
      });
    });
    evictCachedUserSessions(id);
  }

  return { deactivate, restore, find };
}

export type AccountClosingService = ReturnType<
  typeof createAccountClosingService
>;
