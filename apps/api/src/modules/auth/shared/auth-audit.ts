import type { DatabaseExecutor } from "@veolms/database";

import { hashToken } from "./auth.utils.ts";

/** What the audit trail records about sign-in methods and their settings. */
export type AuthAuditEvent =
  | "settings.google_sign_in.enabled"
  | "settings.google_sign_in.disabled"
  | "link.created"
  | "link.removed"
  | "link.rejected"
  | "link.challenge_sent"
  | "link.challenge_failed";

export interface AuthAuditInput {
  event: AuthAuditEvent;
  /** Who did it; null for the system or someone not signed in. */
  actorUserId?: string | null;
  /** Whose sign-in methods it concerns. */
  subjectUserId?: string | null;
  /** The sign-in method involved, for example "google". */
  method?: string | null;
  /** A short reason code, never text from a provider. */
  reason?: string | null;
  /** The address it came from; only its hash is stored. */
  ip?: string | null;
}

/**
 * Records one event in the auth audit trail. The caller's address is stored
 * as a hash so the trail can show two events came from the same place
 * without keeping the address itself.
 */
export async function recordAuthEvent(
  db: DatabaseExecutor,
  input: AuthAuditInput,
): Promise<void> {
  await db
    .insertInto("auth_audit_events")
    .values({
      event: input.event,
      actor_user_id: input.actorUserId ?? null,
      subject_user_id: input.subjectUserId ?? null,
      method: input.method ?? null,
      reason: input.reason ?? null,
      ip_hash: input.ip ? hashToken(input.ip) : null,
    })
    .execute();
}
