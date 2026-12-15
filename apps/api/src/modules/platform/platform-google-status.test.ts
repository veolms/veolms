import assert from "node:assert/strict";
import { test } from "node:test";

import type { GoogleSignInSettings } from "@veolms/config";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { getGoogleSignInStatus } from "./platform-google-status.ts";

/** A database whose only answer is the count of linked Google accounts. */
function databaseWithLinks(count: string | undefined) {
  const filters: unknown[][] = [];
  const database = {
    selectFrom: (table: string) => {
      assert.equal(table, "oauth_accounts");
      return {
        select: () => ({
          where: (...filter: unknown[]) => {
            filters.push(filter);
            return {
              executeTakeFirst: async () =>
                count === undefined ? undefined : { count },
            };
          },
        }),
      };
    },
  } as unknown as Kysely<Database>;
  return { database, filters };
}

const configured: GoogleSignInSettings = {
  clientId: "client",
  clientSecret: "secret",
  promptsOnPage: true,
  unavailableReason: null,
  relay: null,
  returnOrigins: [],
};

await test("the status reports the setting, availability and learners who connected Google", async () => {
  const { database, filters } = databaseWithLinks("7");

  const status = await getGoogleSignInStatus({
    database,
    academyEnabled: async () => true,
    featureOn: async () => true,
    google: configured,
  });

  assert.deepEqual(status, {
    enabled: true,
    available: true,
    reason: null,
    linkedUsers: 7,
  });
  assert.deepEqual(filters, [["provider", "=", "google"]]);
});

await test("an academy that turned Google off is not available, with no links counted as zero", async () => {
  const { database } = databaseWithLinks(undefined);

  const status = await getGoogleSignInStatus({
    database,
    academyEnabled: async () => false,
    featureOn: async () => true,
    google: configured,
  });

  assert.deepEqual(status, {
    enabled: false,
    available: false,
    reason: "disabled_by_academy",
    linkedUsers: 0,
  });
});

await test("the platform switch outranks the academy's setting", async () => {
  const { database } = databaseWithLinks("0");

  const status = await getGoogleSignInStatus({
    database,
    academyEnabled: async () => true,
    featureOn: async () => false,
    google: configured,
  });

  assert.equal(status.enabled, true);
  assert.equal(status.available, false);
  assert.equal(status.reason, "disabled_by_platform");
});
