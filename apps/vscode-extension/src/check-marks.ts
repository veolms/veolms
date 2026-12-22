import { join } from "node:path";

import type { CheckResult } from "@veolms/code-checker";

import { plainWords } from "./check-rows.ts";
import { jumpTarget } from "./jump-target.ts";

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
  file: string;
  line: number;
}

/** The editor side, so the logic runs without vscode: Testing view items and results. */
export interface MarksPort {
  items(items: MarkItem[]): void;
  finish(outcomes: Outcome[]): void;
}

export interface FinishedRun {
  folder: string;
  entry: string;
  /** The lab's own files (editable and read-only), relative. */
  files: string[];
  /** 1-based line of the entry function (function labs). */
  entryLine?: number;
  showHiddenInputs: boolean;
  results: CheckResult[];
}

const HIDDEN = "Hidden check failed.";

export function createCheckMarks(port: MarksPort) {
  let entryFile: string | undefined;
  return {
    /** The entry file of the lab that owns the items, for the Testing view's run button. */
    entryFile: () => entryFile,
    finished(run: FinishedRun): void {
      entryFile = join(run.folder, run.entry);
      const items: MarkItem[] = [];
      const outcomes: Outcome[] = [];
      for (const r of run.results) {
        const to = jumpTarget(r, run) ?? { file: run.entry, line: 1 };
        const file = join(run.folder, to.file);
        // The checker counts lines from 1, VS Code from 0.
        const line = Math.max(0, to.line - 1);
        items.push({ id: r.id, label: r.name, file, line });
        if (r.passed) {
          outcomes.push({ id: r.id, passed: true, file, line });
          continue;
        }
        const plain = r.hidden && !run.showHiddenInputs;
        const text = plain ? HIDDEN : plainWords(r.message ?? "Check failed.");
        outcomes.push({
          id: r.id,
          passed: false,
          text,
          file,
          line,
        });
      }
      port.items(items);
      port.finish(outcomes);
    },
  };
}
