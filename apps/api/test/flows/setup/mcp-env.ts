/**
 * Connecting AI apps switched on for the MCP flow tests. Imported before
 * flow-env.ts (the API reads its config once).
 */
Object.assign(process.env, {
  MCP_ENABLED: "true",
  API_PUBLIC_URL: "https://api.flow.test",
});
