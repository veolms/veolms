import type { LearnerQuizAttempt, MyQuizAssignment } from "@veolms/contracts";

import { countActions, inStore } from "./waitingActionsDb";

/**
 * A quiz of a downloaded course, kept on this device to be taken without
 * internet (services/quizzes/kept-quizzes.ts). In the database of what waits
 * to be sent, so it goes when that goes: signing out, or another account.
 */
export interface KeptQuiz {
  /** The assignment's id. */
  id: string;
  account: string;
  assignment: MyQuizAssignment;
  quizVersionId: string;
  /** It has a time limit, which only the server can keep. */
  timed: boolean;
  /** The try to go on with; null when there is none to take. */
  attempt: LearnerQuizAttempt | null;
  /** Opened from this device: its answers are here and not on the server. */
  begun: boolean;
  /** Handed in: it is in the list of what waits to be sent. */
  handedIn: boolean;
  keptAt: number;
}

/** The account's kept quizzes. Those of any other account are deleted. */
export async function listKeptQuizzes(account: string): Promise<KeptQuiz[]> {
  const all = await inStore<KeptQuiz[]>(
    "readonly",
    [],
    (store) => store.getAll(),
    "quizzes",
  );
  for (const quiz of all) {
    if (quiz.account !== account) void changeKeptQuiz(quiz.id, () => null);
  }
  return all.filter((quiz) => quiz.account === account);
}

/** Changes one in a single step, so two tabs cannot undo each other. */
export async function changeKeptQuiz(
  id: string,
  change: (quiz: KeptQuiz | undefined) => KeptQuiz | null | undefined,
): Promise<void> {
  await inStore<undefined>(
    "readwrite",
    undefined,
    (store) => {
      const reading = store.get(id) as IDBRequest<KeptQuiz | undefined>;
      reading.onsuccess = () => {
        const next = change(reading.result);
        if (next === null) store.delete(id);
        else if (next) store.put(next);
      };
      return null;
    },
    "quizzes",
  );
}

/** What signing out would delete: actions not sent, quizzes not handed in. */
export async function countUnsent(account: string): Promise<number> {
  const [actions, quizzes] = await Promise.all([
    countActions(account),
    listKeptQuizzes(account),
  ]);
  return (
    actions + quizzes.filter((quiz) => quiz.begun && !quiz.handedIn).length
  );
}
