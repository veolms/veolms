import { loadServerConfig } from "@veolms/config";

import { validateNotificationQuietHoursChecks } from "../migrations/20261219120000-validate-notification-quiet-hours-checks.ts";
import { createDatabase } from "./client.ts";
import { assertMigrationSuccess, createMigrator } from "./migrator.ts";
import { seedMissingRolesAndPermissions } from "./seed/rbac.ts";

const config = loadServerConfig(process.env);
const database = createDatabase(config.DATABASE_URL, {
  // Migrations may build indexes on large tables; never cut them off.
  statementTimeoutMillis: 0,
  applicationName: "veolms-migrate",
});

try {
  const resultSet = await createMigrator(database).migrateToLatest();
  assertMigrationSuccess(resultSet);
  await seedMissingRolesAndPermissions(database);
  // Heavy VALIDATE CONSTRAINT scan runs after the migration transaction has
  // committed, so it cannot hold the ADD CONSTRAINT lock over live traffic.
  await validateNotificationQuietHoursChecks(database);
} finally {
  await database.destroy();
}
