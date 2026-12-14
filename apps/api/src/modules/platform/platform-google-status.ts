import type { GoogleSignInStatusResponse } from "@veolms/contracts";
import { googleSignIn, type GoogleSignInSettings } from "@veolms/config";
import type { Database } from "@veolms/database";
import { sql, type Kysely } from "kysely";

import { config } from "../../config.ts";
import { isFeatureOn } from "../authorization/permission-cache.ts";
import { resolveGoogleSignInStatus } from "../auth/oauth/google-availability.ts";

/**
 * What the Platform > Security card shows about Google sign-in: the academy's
 * setting, whether the site can use it right now (the same answer sign-in
 * itself acts on), and how many learners have connected Google. Row-level
 * security keeps the count to this academy.
 */
export async function getGoogleSignInStatus(deps: {
  database: Kysely<Database>;
  academyEnabled: () => Promise<boolean>;
  /** Overridable for tests; the live switch and configuration otherwise. */
  featureOn?: () => Promise<boolean>;
  google?: GoogleSignInSettings;
}): Promise<GoogleSignInStatusResponse> {
  const { database } = deps;
  const [enabled, status, linked] = await Promise.all([
    deps.academyEnabled(),
    resolveGoogleSignInStatus({
      featureOn:
        deps.featureOn ?? (() => isFeatureOn(database, "google_sign_in")),
      academyEnabled: deps.academyEnabled,
      google: deps.google ?? googleSignIn(config),
    }),
    database
      .selectFrom("oauth_accounts")
      .select(sql<string>`count(*)`.as("count"))
      .where("provider", "=", "google")
      .executeTakeFirst(),
  ]);
  return {
    enabled,
    available: status.available,
    reason: status.reason,
    linkedUsers: Number(linked?.count ?? 0),
  };
}
