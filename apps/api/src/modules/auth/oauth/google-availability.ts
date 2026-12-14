import type {
  GoogleSignInSettings,
  GoogleUnavailableReason,
} from "@veolms/config";

import { AppError } from "../../../lib/errors.ts";

export interface GoogleSignInStatus {
  available: boolean;
  reason: GoogleUnavailableReason | null;
}

/**
 * Whether Google sign-in may be used on this site right now. The checks run
 * in a fixed order, and the first that fails names the reason: the platform
 * feature switch, the academy's own setting (only asked once the feature is
 * on), a relay the site needs but lacks, and a missing Google client.
 */
export async function resolveGoogleSignInStatus(deps: {
  featureOn: () => Promise<boolean>;
  academyEnabled: () => Promise<boolean>;
  google: GoogleSignInSettings;
}): Promise<GoogleSignInStatus> {
  if (!(await deps.featureOn())) {
    return { available: false, reason: "disabled_by_platform" };
  }
  if (!(await deps.academyEnabled())) {
    return { available: false, reason: "disabled_by_academy" };
  }
  if (deps.google.unavailableReason) {
    return { available: false, reason: deps.google.unavailableReason };
  }
  if (!deps.google.clientId) {
    return { available: false, reason: "not_configured" };
  }
  return { available: true, reason: null };
}

/**
 * Refuses a Google request when Google sign-in is unavailable. The learner
 * sees one generic message; the reason stays out of it.
 */
export function assertGoogleSignInAvailable(status: GoogleSignInStatus): void {
  if (!status.available) {
    throw new AppError(
      403,
      "GOOGLE_SIGN_IN_UNAVAILABLE",
      "Google sign-in isn't available right now. Use your email to continue.",
    );
  }
}
