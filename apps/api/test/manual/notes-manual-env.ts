/**
 * Where the app for checking note quizzes and labs by hand runs: its own
 * test database and its own ports, so it never touches the real database,
 * a browser test run, or another hand-check app (the quiz check uses
 * 4300 / 43930 / 4390 / 4391). Imported first by notes-quiz-and-lab.server.ts.
 */
export const NOTES_MANUAL_DATABASE_URL =
  "postgresql://veolms:veolms@localhost:5433/veolms_manual_notes_test";

export const NOTES_MANUAL_PORTS = {
  web: 43950,
  api: 4400,
  cdn: 4490,
  control: 4491,
};

/**
 * The browser reaches this app by a name of its own, not 127.0.0.1. Cookies
 * are kept per host name, not per port, so two hand-check apps on 127.0.0.1
 * would overwrite each other's sign-in cookie. Browsers send any
 * *.localhost name to this computer.
 */
export const NOTES_MANUAL_HOST = "notes.localhost";

process.env.JOURNEY_TEST_DATABASE_URL = NOTES_MANUAL_DATABASE_URL;
process.env.JOURNEY_API_PORT = String(NOTES_MANUAL_PORTS.api);
process.env.JOURNEY_CDN_PORT = String(NOTES_MANUAL_PORTS.cdn);
process.env.JOURNEY_CONTROL_PORT = String(NOTES_MANUAL_PORTS.control);
process.env.JOURNEY_WEB_ORIGIN = `http://${NOTES_MANUAL_HOST}:${NOTES_MANUAL_PORTS.web}`;
// Nothing in this check needs AI; keep any key in the environment out.
for (const name of [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "XAI_API_KEY",
  "TYPESAFE_API_KEY",
  "AI_API_KEY",
])
  delete process.env[name];
