/**
 * One API process's webhook worker on its own, for tests that kill it or run
 * two. HANG_LOOKUP: it claims a message and never gets as far as sending it.
 */
import "./webhooks-env.ts";
import { FLOW_DATABASE_URL } from "./flow-env.ts";
import { createDatabase } from "@veolms/database";

const { webhookAddressCheck } =
  await import("../../../src/modules/outgoing-webhooks/webhook-address.ts");
const { createWebhookWorker } =
  await import("../../../src/modules/outgoing-webhooks/webhook-worker.ts");

const quiet = { info() {}, error: console.error } as never;
const database = createDatabase(FLOW_DATABASE_URL);
const worker = createWebhookWorker({
  database,
  logger: quiet,
  addressCheck: webhookAddressCheck(
    true,
    process.env.HANG_LOOKUP ? () => new Promise(() => undefined) : undefined,
  ),
  intervalSeconds: 1,
});
console.log("ready");
await worker.runUntilIdle();
await database.destroy();
