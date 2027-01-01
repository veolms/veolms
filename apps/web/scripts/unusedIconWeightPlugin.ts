import type { Plugin } from "vite";

const ICON_FILE =
  /[\\/]@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/][^\\/]+\.es\.js$/u;

/**
 * Leaves out the icons' "thin" weight, which nothing draws. Each icon
 * carries all six of its weights, made as the page starts; the some 160
 * icons of the start were a sixth lighter without it (71 KB, 17 KB sent).
 *
 * An icon asked for in a weight it does not have draws nothing, so: using
 * `weight="thin"` anywhere means taking this plugin out.
 */
export function unusedIconWeightPlugin(): Plugin {
  return {
    name: "veo-unused-icon-weight",
    apply: "build",
    transform(code, id) {
      if (!ICON_FILE.test(id.split("?")[0]!)) return null;
      const next = withoutWeight(code, "thin");
      return next === null ? null : { code: next, map: null };
    },
  };
}

/** The icon's `new Map([["bold", …], ["thin", …], …])` without one entry. */
function withoutWeight(code: string, weight: string): string | null {
  const start = code.search(new RegExp(`\\[\\s*"${weight}",`, "u"));
  if (start < 0) return null;
  let end = start;
  let depth = 0;
  for (; end < code.length; end += 1) {
    const character = code[end];
    if (character === '"') {
      end = code.indexOf('"', end + 1);
      if (end < 0) return null;
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (depth !== 0 || end >= code.length) return null;
  const before = code.slice(0, start);
  const after = code.slice(end + 1);
  // The comma after it, or before it when it is the last one.
  return /^\s*,/u.test(after)
    ? before + after.replace(/^\s*,/u, "")
    : before.replace(/,\s*$/u, "") + after;
}
