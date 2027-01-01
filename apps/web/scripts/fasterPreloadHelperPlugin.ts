import type { Plugin } from "vite";

const HELPER_ID = "\0vite/preload-helper.js";

/** Vite's own loop over the page's links, run once for every file asked for. */
const LINK_LOOP =
  /for \(let i = links\.length - 1; i >= 0; i--\) \{\s*const link = links\[i\];\s*if \(link\.href === dep && \(!isCss \|\| link\.rel === "stylesheet"\)\) return;\s*\}/u;
const LINKS_LINE = 'const links = document.getElementsByTagName("link");';

/**
 * Vite's helper for loading a piece of the app looks, for every file that
 * piece needs, through every `<link>` of the page for one that already
 * loads it. With some 400 links in a page and hundreds of files that was a
 * quarter of a second of a phone's start (measured on a vivo V2055, admin
 * home, 2 Dec 2026). Here the links are read once per call into a map, and
 * the same question is asked of it: is there a link to this file, and, for
 * a stylesheet, one that is a stylesheet.
 *
 * Nothing else of the helper changes. If a Vite update rewrites the loop,
 * the build says so and leaves the helper as Vite wrote it.
 */
export function fasterPreloadHelperPlugin(): Plugin {
  return {
    name: "veo-faster-preload-helper",
    apply: "build",
    transform(code, id) {
      if (id !== HELPER_ID) return null;
      if (!LINK_LOOP.test(code) || !code.includes(LINKS_LINE)) {
        this.warn(
          "Vite's preload helper has changed: its link lookup is left as it is.",
        );
        return null;
      }
      const next = code
        .replace(
          LINKS_LINE,
          // Per call: links added while it runs are its own, for other files.
          `${LINKS_LINE}\n\t\tlet linkedHrefs;`,
        )
        .replace(
          LINK_LOOP,
          [
            "if (!linkedHrefs) {",
            "\tlinkedHrefs = new Map();",
            "\tfor (let i = 0; i < links.length; i++) {",
            "\t\tconst link = links[i];",
            '\t\tlinkedHrefs.set(link.href, linkedHrefs.get(link.href) === true || link.rel === "stylesheet");',
            "\t}",
            "}",
            "const linkedAsStylesheet = linkedHrefs.get(dep);",
            "if (linkedAsStylesheet !== undefined && (!isCss || linkedAsStylesheet)) return;",
          ].join("\n\t\t\t"),
        );
      return { code: next, map: null };
    },
  };
}
