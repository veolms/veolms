/**
 * Webhooks for the 96-webhooks-* files: messages may go to a receiver on this
 * machine, and the worker runs when a test says so instead of by itself.
 * Imported before flow-env.ts (the API reads its config once).
 */
Object.assign(process.env, {
  OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK: "true",
  OUTGOING_WEBHOOKS_INTERVAL_SECONDS: "0",
});
