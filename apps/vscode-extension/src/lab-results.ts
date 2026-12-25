import { HERE_SCHEME, LAB_SCHEME, type LabArgs } from "./tree-model.ts";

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

/**
 * The badge on a lab row in the list: the failing count. A passed lab has its green icon and no second mark.
 * The lesson the learner is in is written in blue.
 */
export function decorationFor(
  uri: string,
  results: Pick<LabResults, "get">,
): { badge?: string; color?: string; tooltip?: string } | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  if (url.protocol === `${HERE_SCHEME}:`)
    return { color: "textLink.foreground" };
  if (url.protocol !== `${LAB_SCHEME}:`) return undefined;
  // VS Code writes the address back with the "=" encoded.
  if (decodeURIComponent(url.search) === "?done=1") return undefined;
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

/** The lab page's side of the check item: words only for what a page reported, never for what a run did. */
export function createPageSide(
  results: LabResults,
  page: (text?: string) => void,
) {
  let shown: { tooltip: string; args: LabArgs } | undefined;
  let running = false;
  const dispose = results.onChange(() => {
    if (running) return;
    const latest = results.latest();
    const view = statusFor(latest);
    shown = latest && view && { tooltip: view.tooltip, args: latest.args };
    page(view?.text);
  });
  return {
    get shown() {
      return shown;
    },
    /** A run reports or takes back a result: that can only remove the page's words. */
    fromRun(change: () => void): void {
      running = true;
      change();
      running = false;
      if (shown && !results.get(shown.args.assignmentId)) {
        shown = undefined;
        page(undefined);
      }
    },
    dispose,
  };
}

/** The one check item has two writers: Run & check and the lab page. While the run has words, they win. */
export function createCheckLine(draw: (text: string | undefined) => void) {
  let ofRun: string | undefined;
  let ofPage: string | undefined;
  return {
    run(text?: string): void {
      // The page's words are older now, maybe another lab's: they must not come back after the run's.
      if (text !== undefined) ofPage = undefined;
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
export function runStatusBar(
  run: (text?: string) => void,
  page: (text?: string) => void,
) {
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
    /** A run ended before it had words: the page's, maybe another lab's, go too. */
    dropPage() {
      page(undefined);
    },
  };
}
