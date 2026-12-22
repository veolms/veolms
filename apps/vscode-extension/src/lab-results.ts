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

/** The badge on a lab row in the list: the failing count. A pass is the row's own green icon. */
export function decorationFor(
  uri: string,
  results: Pick<LabResults, "get">,
): { badge: string; color?: string; tooltip: string } | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  if (url.protocol !== `${LAB_SCHEME}:`) return undefined;
  const result = results.get(url.pathname.slice(1));
  const failing = result ? result.total - result.passed : 0;
  return failing > 0
    ? { badge: String(Math.min(failing, 99)), tooltip: checks(failing) }
    : undefined;
}

/** The status bar words for the lab page's latest result; undefined before there is one. */
export function statusFor(
  result: LabResult | undefined,
): { text: string; tooltip: string } | undefined {
  if (!result) return undefined;
  const failing = result.total - result.passed;
  return {
    text: failing > 0 ? `$(error) ${checks(failing)}` : "$(pass-filled) Passed",
    tooltip: "Open the lab that was just checked",
  };
}

/** The one check item has two writers: Run & check and the lab page. While the run has words, they win. */
export function createCheckLine(draw: (text: string | undefined) => void) {
  let ofRun: string | undefined;
  let ofPage: string | undefined;
  return {
    run(text?: string): void {
      ofRun = text;
      draw(ofRun ?? ofPage);
    },
    page(text?: string): void {
      ofPage = text;
      draw(ofRun ?? ofPage);
    },
  };
}

/** Run & check's side of the check item, as the bar it writes to. Hidden, its words are only kept. */
export function runStatusBar(run: (text?: string) => void) {
  let text = "";
  let shown = false;
  return {
    get text() {
      return text;
    },
    set text(next: string) {
      text = next;
      if (shown) run(text);
    },
    show() {
      shown = true;
      run(text);
    },
    hide() {
      shown = false;
      run(undefined);
    },
  };
}
