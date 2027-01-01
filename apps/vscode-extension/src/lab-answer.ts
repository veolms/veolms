import {
  codingSolutionResponseSchema,
  type CodingFile,
  type CodingHint,
  type CodingLearnerState,
} from "@veolms/contracts";

import { ApiError, WrongAccountError, type Api } from "./api.ts";
import type { Attempt } from "./attempts.ts";
import {
  answerState,
  hintRows,
  labPassed,
  type AnswerState,
  type HintRow,
} from "./lab-help.ts";
import { LabFilesError } from "./lab-read.ts";
import {
  pickKnown,
  type HintsAt,
  type KnownState,
  type LabSuite,
} from "./lab-suite.ts";

export type AnswerResult =
  | {
      kind: "answer";
      files: CodingFile[];
      state: CodingLearnerState;
      account: string;
    }
  | { kind: "message"; text: string };

const FAILED = "Could not open the answer. Try again.";

/**
 * Asks the site for the answer (it records that it was seen, as the website does).
 * `undefined`: nothing to show, e.g. the account changed meanwhile.
 */
export async function fetchAnswer(
  deps: Parameters<typeof ask>[0],
  site: string,
  assignmentId: string,
): Promise<AnswerResult | undefined> {
  const who = await deps.api.account(site);
  const result = await ask(deps, site, assignmentId, who);
  // Someone else is signed in now: A's reply is never shown or kept for them.
  return (await deps.api.account(site)) === who ? result : undefined;
}

async function ask(
  deps: {
    api: Pick<Api, "post" | "account">;
    /** Sends the queued attempts first, so the site has counted local failures. */
    flush(): Promise<void>;
  },
  site: string,
  assignmentId: string,
  who: string | undefined,
): Promise<AnswerResult | undefined> {
  if (!who) return { kind: "message", text: "Sign in to see the answer." };
  try {
    await deps.flush().catch(() => {});
    const reply = await deps.api.post(
      site,
      `/coding-assignments/${encodeURIComponent(assignmentId)}/solution`,
      codingSolutionResponseSchema,
      undefined,
      who,
    );
    return {
      kind: "answer",
      files: reply.files,
      state: reply.state,
      account: who,
    };
  } catch (error) {
    if (error instanceof WrongAccountError) return undefined;
    if (error instanceof ApiError)
      return {
        kind: "message",
        text:
          error.status === 0
            ? "See the answer needs the internet."
            : (error.serverMessage ?? FAILED),
      };
    return { kind: "message", text: FAILED };
  }
}

export interface HelpDeps {
  fetchAnswer(): Promise<AnswerResult | undefined>;
  writeState(account: string, state: KnownState): Promise<void>;
  /** false: the answer has no file of this lab. */
  compare(files: CodingFile[], account: string): Promise<boolean>;
  show(text: string): void;
  online(): boolean;
  /** False once another lab is on screen: the answer is still kept, but not opened. */
  isCurrent(): boolean;
}

/** Why "See the answer" did nothing: shown only for the lab and account it was for. */
export function createNote() {
  let n: { labKey: string; who: string | null; text: string } | undefined;
  return {
    set: (labKey: string, who: string | null, text: string) =>
      void (n = { labKey, who, text }),
    get: (labKey: string, who: string | null) =>
      n?.labKey === labKey && n.who === who ? n.text : undefined,
    clear: () => void (n = undefined),
  };
}

/** What the strip's help column shows, and what its "See the answer" button does. */
export function createHelp(deps: HelpDeps) {
  return {
    /** Pure: never asks the site for the answer. */
    model(input: {
      help: LabSuite["help"];
      hints: CodingHint[];
      hintsAt?: HintsAt;
      attempts: Pick<Attempt, "passed" | "total" | "status" | "server">[];
      known?: KnownState;
    }): { hints: HintRow[]; answer: AnswerState } {
      const passed = labPassed(input.attempts, input.known);
      const failed = input.known?.failedAttempts ?? 0;
      return {
        // Hints and the answer follow the server's count: only then is the text there.
        hints: hintRows(
          input.hints,
          failed,
          input.known?.passed === true,
          input.hintsAt,
        ),
        answer: answerState(
          input.help,
          failed,
          passed,
          input.known,
          deps.online(),
        ),
      };
    },
    async click(): Promise<void> {
      const r = await deps.fetchAnswer();
      if (!r) return;
      if (r.kind === "message") return deps.show(r.text);
      // Under the account the reply was asked for, never whoever is signed in now.
      await deps.writeState(r.account, pickKnown(r.state));
      if (!deps.isCurrent()) return;
      try {
        if (!(await deps.compare(r.files, r.account)))
          deps.show("This answer has no file to compare.");
      } catch (error) {
        // The lab's own files could not be read: say why, never nothing.
        if (!(error instanceof LabFilesError)) throw error;
        deps.show(error.message);
      }
    },
  };
}
