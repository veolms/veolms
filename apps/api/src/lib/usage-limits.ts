import { checkUsage, type UsageKind } from "@veolms/config";

import { AppError } from "./errors.ts";

/**
 * Asks the site's usage limits (see `setUsageLimitsProvider`) before an
 * action that adds `amount` of `kind`, and refuses with the provider's
 * message when the site may not. With no provider, everything is allowed.
 */
export async function assertUsageAllowed(
  kind: UsageKind,
  amount: number,
): Promise<void> {
  const decision = await checkUsage({ kind, amount });
  if (!decision.allowed) {
    throw new AppError(403, "USAGE_LIMIT_REACHED", decision.message);
  }
}
