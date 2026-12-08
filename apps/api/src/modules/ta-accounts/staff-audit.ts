import {
  TA_ROLE_NAME,
  type DatabaseExecutor,
  type Json,
} from "@veolms/database";

import * as repository from "./ta-accounts.repository.ts";

/**
 * The staff audit log, for modules where a TA account acts (discussions).
 * `recordIfTa` writes only when the actor is a TA account: everyone else's
 * actions cost one indexed read and nothing more. A failed write is dropped:
 * the log never stops what it records. Call it after the action's own
 * transaction, never inside it (a failed insert would abort that).
 */
export function createStaffAudit(database: DatabaseExecutor) {
  return {
    async recordIfTa(
      actor: { id: string; roles?: readonly string[] },
      action: string,
      target: {
        type: string;
        id: string;
        details?: Record<string, Json>;
      },
    ): Promise<void> {
      // Only a TA account holds the "TA" role: skip the read for the rest.
      if (
        actor.roles &&
        !actor.roles.some(
          (role) => role.toLowerCase() === TA_ROLE_NAME.toLowerCase(),
        )
      ) {
        return;
      }
      const actorUserId = actor.id;
      try {
        if (!(await repository.isTaAccount(database, actorUserId))) return;
        await repository.insertAuditEvent(database, {
          subjectUserId: actorUserId,
          actorUserId,
          action,
          targetType: target.type,
          targetId: target.id,
          details: target.details ?? {},
        });
      } catch {
        // Never stops the action it records.
      }
    },
  };
}

export type StaffAudit = ReturnType<typeof createStaffAudit>;
