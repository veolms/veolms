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
  /** Its mark is for older code. */
  old?: boolean;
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
  /** The checks of the lab in this folder. A check that was listed before keeps its mark. */
  items(items: MarkItem[], folder: string): void;
  finish(outcomes: Outcome[]): void;
  /** These checks have marks for older code: they stay, and say so. */
  outdated(ids: string[]): void;
  /** An empty list, with every mark gone for good. */
  clear(): void;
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
  /** `edits()` as it was when the files were read. */
  edits?: number;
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
  /** What the list holds now. */
  let shown: { lab: string; folder: string; entryFile: string } | undefined;
  /** The checks of each lab that have a mark, and whether it is for older code. */
  const marks = new Map<string, Map<string, { old: boolean }>>();
  /** How often each lab's code was changed in this window. */
  const edits = new Map<string, number>();
  const marksOf = (folder: string) => {
    const found = marks.get(folder) ?? new Map<string, { old: boolean }>();
    marks.set(folder, found);
    return found;
  };
  const outdate = (folder: string) => {
    const fresh = [...marksOf(folder)].filter(([, mark]) => !mark.old);
    for (const [, mark] of fresh) mark.old = true;
    if (fresh.length) port.outdated(fresh.map(([check]) => check));
  };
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
      const file = join(folder, lab.entry);
      shown = { lab: name, folder, entryFile: file };
      port.items(
        lab.checks.map(({ id, name }) => ({
          id,
          label: name,
          file,
          line: 0,
          ...(marksOf(folder).get(id)?.old && { old: true }),
        })),
        folder,
      );
    },
    /** The code changed: a mark for the code as it was would be read as one for the code as it is. */
    edited(file: string): void {
      if (!shown || !folderOf(file, [shown.folder])) return;
      edits.set(shown.folder, (edits.get(shown.folder) ?? 0) + 1);
      outdate(shown.folder);
    },
    edits: (folder: string): number => edits.get(folder) ?? 0,
    /** Another learner signed in: nothing of the last one's stays. */
    clear(): void {
      shown = undefined;
      marks.clear();
      port.clear();
    },
    /** The entry file of the lab that owns the items, for the Testing view's run button. */
    entryFile: () => shown?.entryFile,
    /** `some`: only these checks were run, so the list keeps the others. */
    finished(run: FinishedRun, some = false): void {
      // The learner is in another lab by now: its list is not this run's to change.
      if (shown && shown.folder !== run.folder) return;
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
      if (!some) {
        shown = {
          lab: nameOf(
            run.folder,
            items.map((i) => i.id),
          ),
          folder: run.folder,
          entryFile: join(run.folder, run.entry),
        };
        marks.delete(run.folder);
        port.items(items, run.folder);
      }
      port.finish(outcomes);
      for (const o of outcomes) marksOf(run.folder).set(o.id, { old: false });
      // Typed on while the checks ran: these are for the code as it was.
      if (run.edits !== undefined && run.edits !== (edits.get(run.folder) ?? 0))
        outdate(run.folder);
    },
  };
}
