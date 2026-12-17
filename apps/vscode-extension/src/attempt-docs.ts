import { basename, join } from "node:path";

import type { CodingFile } from "@veolms/contracts";

import type { Attempts } from "./attempts.ts";
import type { CheckTerminal } from "./check-terminal.ts";
import { formatChecklist, verdictLines } from "./checklist.ts";
import { sha256 } from "./local-fs.ts";

/** The lab an attempt belongs to. */
export interface DocsLab {
  labKey: string;
  folder: string;
  /** Relative to the folder. */
  entry: string;
  versionId: string;
  showHiddenInputs: boolean;
}

export interface AttemptDocsDeps {
  attempts: Attempts;
  /** The scheme of the virtual documents: `${FLAVOUR.name}-attempt`. */
  scheme: string;
  displayName: string;
  terminal: Pick<CheckTerminal, "show" | "clear" | "write">;
  /** Save the folder's open, unsaved files. */
  saveFiles(folder: string): Promise<void>;
  readFiles(lab: DocsLab): Promise<CodingFile[]>;
  /** Writes inside the lab folder only; throws for a path that would leave it. */
  writeFile(folder: string, path: string, content: string): Promise<void>;
  /** `left` is an attempt document's path, `right` an absolute file. */
  openDiff(left: string, right: string, title: string): Promise<void>;
  pickFile(paths: string[]): Promise<string | undefined>;
}

export function createAttemptDocs(deps: AttemptDocsDeps) {
  // shortcut: hash -> lab is remembered from compare(); a diff tab restored after a window reload shows empty text.
  const labs = new Map<string, string>();
  const pathOf = (labKey: string, n: number, file: string) => {
    const hash = sha256(labKey);
    labs.set(hash, labKey);
    return `/${hash}/${n}/${file}`;
  };

  return {
    scheme: deps.scheme,
    pathOf,
    /** The exact text of that attempt's file; "" when it is not known. */
    async text(path: string): Promise<string> {
      const m = /^\/([^/]+)\/(\d+)\/(.+)$/.exec(path);
      const labKey = m && labs.get(m[1]!);
      if (!m || !labKey) return "";
      const files = await deps.attempts.files(labKey, Number(m[2]));
      return files.find((f) => f.path === m[3])?.content ?? "";
    },

    async compare(lab: DocsLab, n: number): Promise<void> {
      const attempt = (await deps.attempts.list(lab.labKey)).find(
        (a) => a.n === n,
      );
      if (!attempt) return;
      const paths = Object.keys(attempt.files);
      const diff = (file: string) =>
        deps.openDiff(
          pathOf(lab.labKey, n, file),
          join(lab.folder, file),
          `${basename(file)} (attempt ${n} ↔ now)`,
        );
      await diff(lab.entry);
      deps.terminal.show();
      deps.terminal.clear();
      deps.terminal.write([
        ...formatChecklist({
          attempt: n,
          report: { durationMs: 0, results: attempt.results },
          files: paths,
          showHiddenInputs: lab.showHiddenInputs,
        }),
        ...verdictLines({
          status: attempt.status,
          name: deps.displayName,
          localPassed: attempt.total > 0 && attempt.passed === attempt.total,
          attempt: n,
          files: paths,
          showHiddenInputs: lab.showHiddenInputs,
          server: attempt.server,
        }),
      ]);
      const others = paths.filter((p) => p !== lab.entry);
      if (others.length > 0) {
        const picked = await deps.pickFile(others);
        if (picked) await diff(picked);
      }
    },

    /** Undoable: the current code is first kept as a new attempt. */
    async restore(lab: DocsLab, n: number): Promise<void> {
      // Whose log this is, fixed before any awaited work: saving the folder can outlast a sign-in switch.
      const who = await deps.attempts.who(lab.labKey);
      const [latest] = await deps.attempts.list(lab.labKey, who);
      const old = await deps.attempts.files(lab.labKey, n, who);
      if (!latest || old.length === 0) return;
      await deps.saveFiles(lab.folder);
      const current = await deps.readFiles(lab).catch(() => []);
      if (!current.some((f) => f.path === lab.entry)) {
        deps.terminal.show();
        deps.terminal.write([
          "Could not save your current code, so nothing was restored.",
        ]);
        return;
      }
      await deps.attempts.add(
        lab.labKey,
        current,
        { durationMs: 0, results: latest.results },
        lab.versionId,
        // A copy for the learner's own history: never sent.
        { attemptId: null, suiteHash: latest.suiteHash, status: "local" },
        who,
      );
      for (const f of old) await deps.writeFile(lab.folder, f.path, f.content);
    },
  };
}
