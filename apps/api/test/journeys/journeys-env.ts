/**
 * The environment of the API the browser tests talk to: the flow tests'
 * environment (flow-env.ts: test database, captured email, fake payment
 * keys, no storage), with what a real browser needs on top.
 *
 * The ports can be changed through the environment; Playwright's config
 * (apps/web/playwright.config.ts) passes the same values to both sides.
 */
import "./journeys-database.ts";
// The chat assistant is on, with a known agent token (15-assistant.spec.ts
// plays the agent).
import "../flows/setup/assistant-env.ts";
import "../flows/setup/flow-env.ts";
import { FakeLiveKit } from "../flows/setup/fake-livekit.ts";

export const JOURNEY_PORTS = {
  /** The API itself, as the web app calls it. */
  api: Number(process.env.JOURNEY_API_PORT ?? 4100),
  /** Stands in for the CDN: serves the test video (see cdn-server.ts). */
  cdn: Number(process.env.JOURNEY_CDN_PORT ?? 4190),
  /** Test helpers only the tests call (see control-server.ts). */
  control: Number(process.env.JOURNEY_CONTROL_PORT ?? 4191),
  /** Stands in for LiveKit, the live class server (see fake-livekit.ts). */
  livekit: Number(process.env.JOURNEY_LIVEKIT_PORT ?? 4192),
};

const webOrigin = process.env.JOURNEY_WEB_ORIGIN ?? "http://127.0.0.1:43917";

Object.assign(process.env, {
  // The video links the API hands out point at the local test CDN.
  CDN_URL: `http://127.0.0.1:${JOURNEY_PORTS.cdn}`,
  // The web app runs on its own port and calls the API across origins.
  WEB_URL: webOrigin,
  CORS_ORIGINS: webOrigin,
  // Every browser test sends its own X-Forwarded-For address, as a learner
  // behind Cloudflare would. Without it every test would share 127.0.0.1
  // and the per-address limits (5 sign-in codes a minute) would trip.
  TRUST_PROXY: "true",
  // AI apps may ask to be let in (77-allow-ai-app.spec.ts); the admin's own
  // switch for them is still off until a test turns it on.
  MCP_ENABLED: "true",
  API_PUBLIC_URL: `http://127.0.0.1:${JOURNEY_PORTS.api}`,
  // Webhooks go out to a receiver on this machine (97-webhooks.spec.ts).
  OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK: "true",
  OUTGOING_WEBHOOKS_INTERVAL_SECONDS: "1",
});

// Live classes run on a stand-in LiveKit (the flow tests' fake), so the
// workshop page offers Join for a live session and the class page can ask
// for its state. The API reads LIVE_NODES once, when its config is first
// imported, so it is set here; server.ts starts the fake on that port.
export const journeyLiveKit = new FakeLiveKit();
journeyLiveKit.url = `http://127.0.0.1:${JOURNEY_PORTS.livekit}`;
process.env.LIVE_NODES = journeyLiveKit.nodesEnv();
