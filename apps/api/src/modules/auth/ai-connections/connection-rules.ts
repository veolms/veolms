import { holdsRoleBeyondTa } from "../shared/mfa-policy.ts";

/** A connection ends this long after its last passkey or code check, and
 * when it was not used for as long. */
export const CONNECTION_DAYS = 90;
const CONNECTION_MS = CONNECTION_DAYS * 24 * 3_600_000;

interface ConnectionTimes {
  created_at: Date;
  last_used_at: Date | null;
  last_mfa_at: Date;
  revoked_at: Date | null;
}

/** When it ends in any case, even if it is used every day. */
export function connectionEnd(row: Pick<ConnectionTimes, "last_mfa_at">): Date {
  return new Date(row.last_mfa_at.getTime() + CONNECTION_MS);
}

export function isLive(row: ConnectionTimes, now: Date): boolean {
  const used = row.last_used_at ?? row.created_at;
  return (
    !row.revoked_at &&
    now < connectionEnd(row) &&
    now.getTime() - used.getTime() < CONNECTION_MS
  );
}

/**
 * Who may connect an AI app: staff only, never a helper (TA) account (it is
 * a learner's second account, whatever other role it has), and always with a
 * passkey or authenticator set up, also where SKIP_ADMIN_MFA is on.
 */
export function mayConnect(account: {
  roles: readonly string[];
  isTaAccount: boolean;
  hasMfaFactor: boolean;
}): "ok" | "not_staff" | "needs_mfa" {
  if (account.isTaAccount || !holdsRoleBeyondTa(account.roles))
    return "not_staff";
  return account.hasMfaFactor ? "ok" : "needs_mfa";
}
