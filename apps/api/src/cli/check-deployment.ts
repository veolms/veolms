/**
 * Says whether this environment would start as a live deployment
 * (DEPLOYMENT=production), without starting anything.
 *
 * Run it on a server before adding DEPLOYMENT=production to its settings:
 *
 *   node --env-file=/etc/veolms-api/api.env apps/api/src/cli/check-deployment.ts
 *
 * It prints "safe" or the name of the setting that would stop the API from
 * starting. It never prints a setting's value.
 */
/* eslint-disable no-console -- an operator CLI: the terminal is its output */
import { loadServerConfig } from "@veolms/config";

try {
  const config = loadServerConfig({ ...process.env, DEPLOYMENT: "production" });
  console.log(
    `safe: this environment starts with DEPLOYMENT=production (NODE_ENV stays ${config.NODE_ENV}).`,
  );
  if (config.TEST_LOGIN_ACCOUNTS.size > 0) {
    console.log(
      `note: ${config.TEST_LOGIN_ACCOUNTS.size} shared test account(s) with a fixed sign-in code are configured (TEST_LOGIN_ACCOUNTS).`,
    );
  }
  if (config.TRUST_PROXY === true) {
    console.log(
      "note: TRUST_PROXY=true accepts any X-Forwarded-For; use the number of proxies instead.",
    );
  }
  if (config.VIDEO_DISPATCH_STRATEGY === "worker") {
    // This check reads settings only; the API logs a warning at run time
    // when jobs wait and no worker has been seen for 5 minutes.
    console.log(
      "note: VIDEO_DISPATCH_STRATEGY=worker needs a running media worker (pm2 start ecosystem.config.cjs --only veolms-media-worker, or the veolms/media-worker image).",
    );
  }
  process.exit(0);
} catch (error) {
  console.error(
    `NOT safe: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
