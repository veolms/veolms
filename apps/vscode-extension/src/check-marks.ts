import { join } from "node:path";

import { folderOf } from "./lab-run.ts";

import type { CheckResult } from "@veolms/code-checker";

import { checkRow, plainWords, type CheckRow } from "./check-rows.ts";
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
  /** `blank`: with no marks, also where the same checks had some. */
  items(items: MarkItem[], blank: boolean): void;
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

/** The note beside the code: one line when the values are short, else each value laid out below it. */
function noteText(r: CheckResult, row: CheckRow): string {
  if (row.want === undefined) return plainWords(r.message ?? "Check failed.");
  const word = row.word ?? "Should be";
  const got = row.got ?? "nothing";
  return `${row.want}${got}`.includes("\n")
    ? `You got a different result.\n\n${word}:\n${row.want}\n\nYou got:\n${got}`
    : `${word} ${row.want}, you got ${got}`;
}

export function createCheckMarks(port: MarksPort) {
  let entryFile: string | undefined;
  /** What the list holds now. */
  let shown: { lab: string; folder: string; items: MarkItem[] } | undefined;
  /** Some check has a mark. */
  let marked = false;
  const nameOf = (folder: string, ids: string[]) =>
    [folder, ...ids.toSorted()].join("\n");
  return {
    /** A lab was opened: its checks are listed, not run yet. A list that is up already keeps its marks. */
    listed(lab: {
      folder: string;
      entry: string;
      checks: { id: string; name: string }[];
    }): void {
      const { folder } = lab;
      const name = nameOf(
        folder,
        lab.checks.map((c) => c.id),
      );
      if (shown?.lab === name) return;
      entryFile = join(folder, lab.entry);
      const file = entryFile;
      const items = lab.checks.map((c) => ({
        id: c.id,
        label: c.name,
        file,
        line: 0,
      }));
      shown = { lab: name, folder, items };
      marked = false;
      port.items(items, true);
    },
    /** The code changed: a mark for the code as it was would be read as one for the code as it is. */
    edited(file: string): void {
      if (!marked || !shown || !folderOf(file, [shown.folder])) return;
      marked = false;
      port.items(shown.items, true);
    },
    /** The entry file of the lab that owns the items, for the Testing view's run button. */
    entryFile: () => entryFile,
    /** `some`: only these checks were run, so the list keeps the others. */
    finished(run: FinishedRun, some = false): void {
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
        const text = plain ? HIDDEN : noteText(r, checkRow(r, true));
        outcomes.push({
          id: r.id,
          passed: false,
          text,
          file,
          line,
        });
      }
      marked = true;
      if (!some) {
        shown = {
          lab: nameOf(
            run.folder,
            items.map((i) => i.id),
          ),
          folder: run.folder,
          items,
        };
        port.items(items, false);
      }
      port.finish(outcomes);
    },
  };
}
