import { join } from "node:path";

import type { CheckResult } from "@veolms/code-checker";

export interface MarkItem {
  id: string;
  label: string;
  /** Absolute path. */
  file: string;
  /** 0-based. */
  line: number;
}

export interface Outcome {
  id: string;
  passed: boolean;
  text?: string;
  expected?: string;
  actual?: string;
  file: string;
  line: number;
}

/** The editor side, so the logic runs without vscode: Testing view items, results, line decorations. */
export interface MarksPort {
  items(items: MarkItem[]): void;
  finish(outcomes: Outcome[]): void;
  /** Replaces all marks of one file; an empty list clears it. */
  decorate(file: string, marks: { line: number; text: string }[]): void;
}

export interface FinishedRun {
  folder: string;
  entry: string;
  showHiddenInputs: boolean;
  results: CheckResult[];
}

/** VS Code reports fsPath with a lowercase drive letter; one key form on both sides. */
export const keyOf = (path: string) =>
  path.replace(/^[A-Za-z]:/, (d) => d.toLowerCase());

const HIDDEN = "Hidden check failed.";

export function createCheckMarks(port: MarksPort) {
  let decorated = new Set<string>();
  let entryFile: string | undefined;
  return {
    /** The entry file of the lab that owns the items, for the Testing view's run button. */
    entryFile: () => entryFile,
    finished(run: FinishedRun): void {
      entryFile = join(run.folder, run.entry);
      for (const file of decorated) port.decorate(file, []);
      decorated = new Set();
      const items: MarkItem[] = [];
      const outcomes: Outcome[] = [];
      const marks = new Map<string, { line: number; text: string }[]>();
      for (const r of run.results) {
        const file = join(run.folder, r.file ?? run.entry);
        // The checker counts lines from 1, VS Code from 0.
        const line = Math.max(0, (r.line ?? 1) - 1);
        items.push({ id: r.id, label: r.name, file, line });
        if (r.passed) {
          outcomes.push({ id: r.id, passed: true, file, line });
          continue;
        }
        const plain = r.hidden && !run.showHiddenInputs;
        const text = plain ? HIDDEN : (r.message ?? "Check failed.");
        outcomes.push({
          id: r.id,
          passed: false,
          text,
          ...(!plain && { expected: r.expected, actual: r.actual }),
          file,
          line,
        });
        const key = keyOf(file);
        const list = marks.get(key) ?? [];
        // One line only; cut by characters so a surrogate pair stays whole.
        const one = Array.from(text.replace(/\s+/g, " ")).slice(0, 60).join("");
        list.push({ line, text: `✗ ${one}` });
        marks.set(key, list);
      }
      port.items(items);
      port.finish(outcomes);
      for (const [file, list] of marks) {
        port.decorate(file, list);
        decorated.add(file);
      }
    },
    /** A file was edited: its marks no longer match the code. */
    edited(file: string): void {
      const key = keyOf(file);
      if (decorated.delete(key)) port.decorate(key, []);
    },
  };
}
