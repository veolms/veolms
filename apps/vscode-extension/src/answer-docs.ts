import { basename, join } from "node:path";

import type { CodingFile } from "@veolms/contracts";

import type { AttemptDocsDeps } from "./attempt-docs.ts";
import type { Account } from "./attempts.ts";
import { sha256 } from "./local-fs.ts";

export interface AnswerLab {
  labKey: string;
  folder: string;
  /** Relative to the folder. */
  entry: string;
  files: string[];
}

export interface AnswerDocsDeps {
  /** The scheme of the virtual documents: `${FLAVOUR.name}-answer`. */
  scheme: string;
  /** The learner's own file on the left, the answer on the right. */
  openDiff(
    answer: { scheme: string; path: string },
    file: string,
    title: string,
  ): Promise<void>;
  pickFile(paths: string[]): Promise<string | undefined>;
}

/** The lab answer, kept in memory only, opened beside the learner's own code. */
export function createAnswerDocs(deps: AnswerDocsDeps) {
  const texts = new Map<string, string>();
  // clear() bumps it: a compare that was waiting on the learner must not bring a cleared answer back.
  let generation = 0;

  return {
    scheme: deps.scheme,
    text: (path: string): string => texts.get(path) ?? "",
    /** Take this when the learner clicks, before any waiting: a clear after it cancels that click's compare. */
    mark: (): number => generation,

    /** Opens the compare view; false when the answer has no file of this lab. */
    async compare(
      lab: AnswerLab,
      answer: CodingFile[],
      who: Account,
      /** `mark()` from the start of the click. */
      since: number = generation,
    ): Promise<boolean> {
      // Only files the lab itself has: the answer's notes or support files never open.
      const matches = answer.filter((f) => lab.files.includes(f.path));
      if (matches.length === 0) return false;
      const started = since;
      const hash = sha256(`${who}\n${lab.labKey}`);
      const diff = async (f: CodingFile) => {
        if (generation !== started) return false;
        const path = `/${hash}/${f.path}`;
        texts.set(path, f.content);
        await deps.openDiff(
          { scheme: deps.scheme, path },
          join(lab.folder, f.path),
          `${basename(f.path)} (yours ↔ the answer)`,
        );
        return generation === started;
      };
      const first = matches.find((f) => f.path === lab.entry) ?? matches[0]!;
      if (!(await diff(first))) return false;
      const others = matches.filter((f) => f !== first).map((f) => f.path);
      if (others.length > 0) {
        const picked = await deps.pickFile(others);
        const file = matches.find((f) => f.path === picked);
        if (generation !== started) return false;
        if (file && !(await diff(file))) return false;
      }
      return true;
    },

    clear: () => {
      generation++;
      texts.clear();
    },
  };
}
