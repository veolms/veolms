// pm2 process file for the built-in media worker (apps/media-worker), used
// when the API runs with VIDEO_DISPATCH_STRATEGY=worker. It is separate from
// ecosystem.config.cjs, so starting or reloading the API never touches it.
//
// Start it once on a server that has the repository and its .env:
//   pm2 start media-worker.config.cjs && pm2 save
// After a deploy (running jobs finish, or go back to the queue):
//   pm2 restart media-worker.config.cjs --update-env
// pm2 recognises a process file by its ending: keep `.config.cjs`.
const path = require("node:path");

// MEDIA_WORKER_DRAIN_SECONDS (default 60): how long running jobs may finish
// on SIGTERM before they are given back to the queue. pm2 does not load .env
// itself, so read it from the same file the worker reads; the shell
// environment still wins, as it does for node's --env-file.
const envFile = path.join(__dirname, ".env");
let fileEnv = {};
try {
  fileEnv = require("node:util").parseEnv(
    require("node:fs").readFileSync(envFile, "utf8"),
  );
} catch {
  // Missing or unreadable .env: fall back to the shell environment.
}
const drainSeconds = Number.parseInt(
  process.env.MEDIA_WORKER_DRAIN_SECONDS ??
    fileEnv.MEDIA_WORKER_DRAIN_SECONDS ??
    "",
  10,
);

module.exports = {
  apps: [
    {
      name: "veolms-media-worker",
      cwd: path.join(__dirname, "apps/media-worker"),
      script: "src/index.ts",
      interpreter: "node",
      node_args: [`--env-file-if-exists=${path.join(__dirname, ".env")}`],
      exec_mode: "fork",
      instances: 1,
      // Drain time plus 20 s to give jobs back and remove its row before
      // pm2 sends SIGKILL.
      kill_timeout:
        ((Number.isFinite(drainSeconds) && drainSeconds >= 0
          ? drainSeconds
          : 60) +
          20) *
        1000,
      // Restarted after a crash (e.g. the database was briefly away).
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5_000,
    },
  ],
};
