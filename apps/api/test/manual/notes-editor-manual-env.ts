/**
 * Where the app for checking the "one idea at a time" notes editor by hand
 * runs: its own test database and its own ports, so it never touches the
 * real database, a browser test run, or another hand-check app (the notes
 * check uses 4400 / 43950 / 4490 / 4491, the quiz check 4300 / 43930 /
 * 4390 / 4391). Imported first by notes-editor.server.ts.
 */
export const EDITOR_MANUAL_DATABASE_URL =
  "postgresql://veolms:veolms@localhost:5433/veolms_manual_editor_test";

export const EDITOR_MANUAL_PORTS = {
  web: 43980,
  api: 4420,
  /** The stand-in CDN, which is also the stand-in object storage. */
  cdn: 4510,
  /** API port + 91: where the web app's local sign-in row looks for it. */
  control: 4511,
};

/**
 * The browser reaches this app by a name of its own, not 127.0.0.1. Cookies
 * are kept per host name, not per port, so two hand-check apps on 127.0.0.1
 * would overwrite each other's sign-in cookie. Browsers send any
 * *.localhost name to this computer.
 */
export const EDITOR_MANUAL_HOST = "editor.localhost";

/**
 * Where the API keeps uploaded files in this app: the local store in
 * notes-editor-object-store.ts, on the CDN port. flow-env.ts points storage
 * at an unreachable address, so these are set after it (see
 * notes-editor.server.ts). Path style keeps the bucket in the path:
 * http://127.0.0.1:4510/<bucket>/<key>.
 */
export const EDITOR_MANUAL_STORAGE_ENV = {
  STORAGE_ENDPOINT: `http://127.0.0.1:${EDITOR_MANUAL_PORTS.cdn}`,
  STORAGE_FORCE_PATH_STYLE: "true",
  STORAGE_BUCKET: "veolms-editor-check",
};

process.env.JOURNEY_TEST_DATABASE_URL = EDITOR_MANUAL_DATABASE_URL;
process.env.JOURNEY_API_PORT = String(EDITOR_MANUAL_PORTS.api);
process.env.JOURNEY_CDN_PORT = String(EDITOR_MANUAL_PORTS.cdn);
process.env.JOURNEY_CONTROL_PORT = String(EDITOR_MANUAL_PORTS.control);
process.env.JOURNEY_WEB_ORIGIN = `http://${EDITOR_MANUAL_HOST}:${EDITOR_MANUAL_PORTS.web}`;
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
