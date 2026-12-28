// The environment a web build runs in, the same for every pass of it.

import path from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

/** Reads the workspace's .env files into process.env. */
export function loadBuildEnvironment() {
  for (const environmentFile of [".env.production", ".env"]) {
    try {
      // Node does not overwrite an existing process.env value, so an explicit
      // CI/deployment variable still wins over the checked-in production URL.
      process.loadEnvFile(path.join(workspaceRoot, environmentFile));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  for (const name of ["STATIC_BUILD_API_URL", "VITE_API_BASE_URL"]) {
    if (process.env[name]) {
      process.env[name] = process.env[name].replace("localhost", "127.0.0.1");
    }
  }
}
