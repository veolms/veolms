import type { Plugin } from "vite";

/** The module whose built file names the player of this build. */
const HOOK_MODULE = /[\\/]learning[\\/]player[\\/]usePlayerBuildRefresh\.ts$/u;

/**
 * Writes `player-build.txt`: the built file that holds the player's build
 * refresh hook. A tab compares it with its own file to know that the site's
 * player has changed (usePlayerBuildRefresh.ts), also on a site that keeps
 * the files of earlier builds, where its own file still answers.
 */
export function playerBuildMarkPlugin(): Plugin {
  return {
    name: "veo-player-build-mark",
    apply: "build",
    generateBundle(_options, bundle) {
      if (this.environment.name !== "client") return;
      for (const file of Object.values(bundle)) {
        if (
          file.type === "chunk" &&
          file.moduleIds.some((id) => HOOK_MODULE.test(id))
        ) {
          this.emitFile({
            type: "asset",
            fileName: "player-build.txt",
            source: `/${file.fileName}`,
          });
          return;
        }
      }
      this.warn("The player's build refresh module is in no chunk.");
    },
  };
}
