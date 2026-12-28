/**
 * Safety checks for databases the test setup is allowed to drop and rebuild.
 * Every preparation path (flow, browser journey and manual check servers) goes
 * through this guard before connecting to the maintenance database.
 *
 * Error messages never include the connection URL, credentials or query string.
 */

export interface SafeTestDatabase {
  /** Normalized connection URL; safe to pass to the database client. */
  url: URL;
  /** Database name exactly as it appears in the URL path. */
  databaseName: string;
  /** Host and port only, safe to show in diagnostics. */
  host: string;
}

const RESERVED_DATABASES = new Set(["postgres", "template0", "template1"]);
const PRODUCTION_ENV_KEYS = [
  "APP_ENV",
  "ENVIRONMENT",
  "DEPLOY_ENV",
  "RAILWAY_ENVIRONMENT",
  "VERCEL_ENV",
  "RENDER_ENV",
  "NETLIFY_CONTEXT",
] as const;
const PRODUCTION_TOKENS =
  /(^|[^a-z0-9])(prod|production|prd|live)([^a-z0-9]|$)/iu;

function isProductionValue(value: string | undefined): boolean {
  return /^(prod|production|live)$/iu.test(value?.trim() ?? "");
}

function assertNotProductionEnvironment(
  context: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (isProductionValue(env.NODE_ENV)) {
    throw new Error(
      `${context} refuse to use a test database while NODE_ENV is production.`,
    );
  }
  const deployment = env.DEPLOYMENT?.trim().toLowerCase();
  if (deployment === "production" || deployment === "test") {
    throw new Error(
      `${context} refuse to use a test database while DEPLOYMENT is "${deployment}".`,
    );
  }
  for (const key of PRODUCTION_ENV_KEYS) {
    if (isProductionValue(env[key])) {
      throw new Error(
        `${context} refuse to use a test database while ${key} marks this as a production environment.`,
      );
    }
  }
  const render = env.RENDER?.trim().toLowerCase();
  if (render === "true" || render === "1" || env.FLY_APP_NAME) {
    throw new Error(
      `${context} refuse to use a test database inside a hosted production environment.`,
    );
  }
}

/**
 * Validates a test database URL before it can be dropped, recreated or
 * connected to. Fails closed on malformed URLs, missing database names,
 * production-like environments, hosts or names, and names that do not follow
 * the repository's "contains test" convention.
 */
export function assertSafeTestDatabaseUrl(
  databaseUrl: string,
  context = "The flow tests",
): SafeTestDatabase {
  assertNotProductionEnvironment(context);

  if (typeof databaseUrl !== "string" || databaseUrl.trim() === "") {
    throw new Error(
      `${context} need a PostgreSQL test database URL (set FLOW_TEST_DATABASE_URL).`,
    );
  }

  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error(
      `${context} received an invalid database URL. Expected a postgresql:// URL with a database name containing "test".`,
    );
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error(
      `${context} only support postgres:// or postgresql:// database URLs (got protocol "${url.protocol}").`,
    );
  }
  if (!url.hostname) {
    throw new Error(`${context} database URL is missing a host name.`);
  }

  const host = url.hostname.toLowerCase();
  const hostLabels = host.split(/[.-]/u);
  if (
    PRODUCTION_TOKENS.test(host) ||
    hostLabels.some(
      (label) => label === "prod" || label === "prd" || label === "live",
    )
  ) {
    throw new Error(
      `${context} refuse a production-like database host "${url.hostname}". Use a dedicated test database.`,
    );
  }

  let rawName: string;
  try {
    rawName = decodeURIComponent(url.pathname.replace(/^\//u, ""));
  } catch {
    throw new Error(`${context} database URL has an invalid database name.`);
  }
  if (!rawName || rawName.includes("/") || /[\0\r\n]/u.test(rawName)) {
    throw new Error(
      `${context} database URL is missing a valid database name.`,
    );
  }
  const databaseName = rawName;
  if (RESERVED_DATABASES.has(databaseName.toLowerCase())) {
    throw new Error(
      `${context} cannot use the maintenance database "${databaseName}" as a test database.`,
    );
  }
  if (!/^[A-Za-z_][A-Za-z0-9_$-]*$/u.test(databaseName)) {
    throw new Error(
      `${context} database name must contain only letters, digits, underscores, dollar signs or hyphens.`,
    );
  }
  if (!/test/iu.test(databaseName)) {
    throw new Error(
      context === "The flow tests"
        ? `The flow tests drop and recreate their database, so its name must contain "test" (got "${databaseName}").`
        : `${context} refuse to drop and recreate a database whose name does not contain "test" (got "${databaseName}").`,
    );
  }
  if (PRODUCTION_TOKENS.test(databaseName)) {
    throw new Error(
      `${context} refuse a production-like database name "${databaseName}". Use a dedicated test database.`,
    );
  }

  return {
    url,
    databaseName,
    host: url.host,
  };
}

/** Quotes an already validated PostgreSQL identifier. */
export function quoteDatabaseIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}
