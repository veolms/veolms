import { LAB_SCHEME, type LabArgs } from "./tree-model.ts";

export interface LabResult {
  passed: number;
  total: number;
  args: LabArgs;
}

/** The last check result of each lab, as its page reported it (kept while the window is open). */
export function createLabResults() {
  const byLab = new Map<string, LabResult>();
  const listeners = new Set<() => void>();
  let latest: LabResult | undefined;
  const key = (assignmentId: string) => assignmentId.toLowerCase();
  return {
    set(args: LabArgs, passed: number, total: number): void {
      latest = { passed, total, args };
      byLab.set(key(args.assignmentId), latest);
      for (const listener of listeners) listener();
    },
    /** Forgets a lab's result (and the latest, when it is that lab's). */
    clear(assignmentId: string): void {
      const had = byLab.delete(key(assignmentId));
      if (latest && key(latest.args.assignmentId) === key(assignmentId))
        latest = undefined;
      if (had) for (const listener of listeners) listener();
    },
    get: (assignmentId: string): LabResult | undefined =>
      byLab.get(key(assignmentId)),
    latest: (): LabResult | undefined => latest,
    onChange(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type LabResults = ReturnType<typeof createLabResults>;

const checks = (n: number) => `${n} ${n === 1 ? "check" : "checks"} failing`;

/** The badge on a lab row in the list: the failing count, or a tick. */
export function decorationFor(
  uri: string,
  results: Pick<LabResults, "get">,
): { badge: string; color: string; tooltip: string } | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  if (url.protocol !== `${LAB_SCHEME}:`) return undefined;
  const result = results.get(url.pathname.slice(1));
  const failing = result ? result.total - result.passed : 0;
  if (failing > 0)
    return {
      badge: String(Math.min(failing, 99)),
      color: "list.errorForeground",
      tooltip: checks(failing),
    };
  // VS Code hands the address back with the query's "=" encoded.
  const done = new URLSearchParams(decodeURIComponent(url.search)).get("done");
  if (result || done === "1")
    return {
      badge: "✓",
      color: "gitDecoration.addedResourceForeground",
      tooltip: "Passed",
    };
  return undefined;
}

/** The status bar text for the latest result; undefined before there is one. */
export function statusFor(
  result: LabResult | undefined,
  name: string,
): { text: string; tooltip: string } | undefined {
  if (!result) return undefined;
  const failing = result.total - result.passed;
  return failing > 0
    ? {
        text: `$(error) ${name}: ${checks(failing)}`,
        tooltip: "Open the lab that was just checked",
      }
    : {
        text: `$(pass-filled) ${name}: lab passed`,
        tooltip: "Open the lab that was just checked",
      };
}
