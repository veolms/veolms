import { basename, join } from "node:path";

import type { CodingFile } from "@veolms/contracts";

import type { Account, Attempts } from "./attempts.ts";
import type { CheckTerminal, TerminalLab } from "./check-terminal.ts";
import { formatChecklist, verdictLines } from "./checklist.ts";
import { isFor, readLabState } from "./lab-state.ts";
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
  /** A checklist is about to be written for this lab: its terminal links belong to it. */
  showing?(lab: TerminalLab): void;
  /** Save the folder's open, unsaved files. */
  saveFiles(folder: string): Promise<void>;
  readFiles(lab: DocsLab): Promise<CodingFile[]>;
  /** Writes inside the lab folder only; throws for a path that would leave it. */
  writeFile(folder: string, path: string, content: string): Promise<void>;
  /** `left` is a virtual document, `right` an absolute file. */
  openDiff(
    left: { scheme: string; path: string },
    right: string,
    title: string,
  ): Promise<void>;
  pickFile(paths: string[]): Promise<string | undefined>;
}

export function createAttemptDocs(deps: AttemptDocsDeps) {
  // shortcut: hash -> lab is remembered from compare(); a diff tab restored after a window reload shows empty text.
  // The hash covers the account too: an open diff keeps showing the snapshot of the account it was opened for.
  const labs = new Map<string, { labKey: string; who: Account }>();
  const pathOf = (
    labKey: string,
    n: number,
    file: string,
    who: Account = null,
  ) => {
    const hash = sha256(who ? `${who}\n${labKey}` : labKey);
    labs.set(hash, { labKey, who });
    return `/${hash}/${n}/${file}`;
  };

  return {
    scheme: deps.scheme,
    pathOf,
    /** The exact text of that attempt's file; "" when it is not known. */
    async text(path: string): Promise<string> {
      const m = /^\/([^/]+)\/(\d+)\/(.+)$/.exec(path);
      const lab = m && labs.get(m[1]!);
      if (!m || !lab) return "";
      const files = await deps.attempts.files(
        lab.labKey,
        Number(m[2]),
        lab.who,
      );
      return files.find((f) => f.path === m[3])?.content ?? "";
    },

    /** `who`: the account the attempt was chosen under; left out, the one signed in now. */
    async compare(lab: DocsLab, n: number, who?: Account): Promise<void> {
      const owner = who ?? (await deps.attempts.who(lab.labKey));
      const attempt = (await deps.attempts.list(lab.labKey, owner)).find(
        (a) => a.n === n,
      );
      if (!attempt) return;
      const paths = Object.keys(attempt.files);
      const diff = (file: string) =>
        deps.openDiff(
          { scheme: deps.scheme, path: pathOf(lab.labKey, n, file, owner) },
          join(lab.folder, file),
          `${basename(file)} (attempt ${n} ↔ now)`,
        );
      await diff(lab.entry);
      deps.terminal.clear();
      deps.showing?.({ folder: lab.folder, files: paths });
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

    /**
     * Undoable: the current code is first kept as a new attempt.
     * `chosen`: the account and attempt the learner picked; if another account is signed in
     * now, or that number is another attempt, nothing is written. Returns whether it restored.
     */
    async restore(
      lab: DocsLab,
      n: number,
      chosen?: { who: Account; attemptId: string | null },
    ): Promise<boolean> {
      // Whose log this is, fixed before any awaited work: saving the folder can outlast a sign-in switch.
      const who = await deps.attempts.who(lab.labKey);
      if (chosen && chosen.who !== who) return false;
      const state = await readLabState(lab.folder);
      if (state && !isFor(state, who ?? undefined)) {
        deps.terminal.show();
        deps.terminal.write([
          "This folder holds the work of another account, so nothing was restored. Open the lab from the course list to get your own.",
        ]);
        return false;
      }
      const list = await deps.attempts.list(lab.labKey, who);
      const [latest] = list;
      if (chosen && list.find((a) => a.n === n)?.attemptId !== chosen.attemptId)
        return false;
      const old = await deps.attempts.files(lab.labKey, n, who);
      if (!latest || old.length === 0) return false;
      await deps.saveFiles(lab.folder);
      if (chosen && (await deps.attempts.who(lab.labKey)) !== who) return false;
      const current = await deps.readFiles(lab).catch(() => []);
      if (!current.some((f) => f.path === lab.entry)) {
        deps.terminal.show();
        deps.terminal.write([
          "Could not save your current code, so nothing was restored.",
        ]);
        return false;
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
      // The backup stays with its author; the folder is written only while that account is still signed in.
      const stillOwner = async () =>
        !chosen || (await deps.attempts.who(lab.labKey)) === who;
      for (const f of old) {
        if (!(await stillOwner())) return false;
        await deps.writeFile(lab.folder, f.path, f.content);
      }
      return true;
    },
  };
}
