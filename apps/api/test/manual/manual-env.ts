/**
 * Where the app for hand checks runs: its own test database and its own
 * ports, so it never touches the real database or a browser test run.
 * Imported first by the files in this folder.
 */
export const MANUAL_DATABASE_URL =
  "postgresql://veolms:veolms@localhost:5433/veolms_manual_check_test";

export const MANUAL_PORTS = {
  web: 43930,
  api: 4300,
  cdn: 4390,
  control: 4391,
};

process.env.JOURNEY_TEST_DATABASE_URL = MANUAL_DATABASE_URL;
// The journey setup prefers this one when the shell sets it, and drops it.
process.env.FLOW_TEST_DATABASE_URL = MANUAL_DATABASE_URL;
process.env.JOURNEY_API_PORT = String(MANUAL_PORTS.api);
process.env.JOURNEY_CDN_PORT = String(MANUAL_PORTS.cdn);
process.env.JOURNEY_CONTROL_PORT = String(MANUAL_PORTS.control);
process.env.JOURNEY_WEB_ORIGIN = `http://127.0.0.1:${MANUAL_PORTS.web}`;
// No AI key from the environment: AI is set up by hand in Platform → AI.
for (const name of [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "XAI_API_KEY",
  "TYPESAFE_API_KEY",
  "FIREWORKS_API_KEY",
  "AI_API_KEY",
])
  delete process.env[name];
