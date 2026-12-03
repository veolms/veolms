/**
 * Ports of everything the browser tests start. playwright.config.ts passes
 * them to the web app and the test server; the tests read them from here.
 */
/**
 * Each can be moved with JOURNEY_WEB_PORT / JOURNEY_API_PORT /
 * JOURNEY_CDN_PORT / JOURNEY_CONTROL_PORT (two runs on one computer).
 */
const fromEnv = (name: string, fallback: number) =>
  Number(process.env[name] ?? fallback);

export const PORTS = {
  /** The web app (React Router dev server). */
  web: fromEnv("JOURNEY_WEB_PORT", 43917),
  /** The API, on its own test database. */
  api: fromEnv("JOURNEY_API_PORT", 4100),
  /** The stand-in CDN serving the test video. */
  cdn: fromEnv("JOURNEY_CDN_PORT", 4190),
  /** Test helpers (apps/api/test/journeys/control-server.ts). */
  control: fromEnv("JOURNEY_CONTROL_PORT", 4191),
};

export const WEB_URL = `http://127.0.0.1:${PORTS.web}`;
export const CONTROL_URL = `http://127.0.0.1:${PORTS.control}`;
