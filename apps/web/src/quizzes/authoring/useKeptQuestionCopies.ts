import { useEffect } from "react";
import {
  sameValue,
  useEditorDrafts,
  useKeptRecords,
} from "../../editing/drafts";
import type { EditableQuestion } from "./quizAuthoringModel";
import { copyOf, isQuestion, keptQuestionOf, wordsOf } from "./useKeptQuizWork";

export interface KeptQuestionCopiesArgs {
  quizId: string | null;
  questions: readonly EditableQuestion[];
  /** The quiz is not being fetched: its questions are not a stale cache's. */
  settled: boolean;
  /** Another question is open: the copy waits until it is closed. */
  openQuestionId: string | null;
  enabled: boolean;
  /** Matches the copy's slot to the kept record just moved there. */
  resolveAgain: (path: string) => void;
  openQuestion: (question: EditableQuestion) => void;
}

/**
 * One Save page: a question typed in just before its published quiz was
 * copied for editing (every question gets a new id) is kept under the old
 * id. It is moved to the question that reads exactly like it, put back
 * there like any kept text (held until Keep or Discard) and opened, as
 * `useKeptQuizWork` does on the other pages. When no one question reads like
 * it, it stays kept, untouched.
 */
export function useKeptQuestionCopies({
  quizId,
  questions,
  settled,
  openQuestionId,
  enabled,
  resolveAgain,
  openQuestion,
}: KeptQuestionCopiesArgs) {
  const drafts = useEditorDrafts();
  const kept = useKeptRecords(`quiz:${quizId}.question:`);

  useEffect(() => {
    if (!enabled || !quizId || !drafts || !settled || openQuestionId) return;
    const prefix = `quiz:${quizId}.question:`;
    for (const record of kept) {
      const id = record.path.slice(prefix.length);
      if (id.startsWith("temp-q-") || questions.some((q) => q.id === id))
        continue;
      const copy = copyOf(record, questions);
      // Never onto a question that has kept work of its own.
      if (
        !copy ||
        !isQuestion(record.value) ||
        kept.some((other) => other.path === `${prefix}${copy.id}`)
      )
        continue;
      const saved = keptQuestionOf(copy);
      if (sameValue(wordsOf(saved), wordsOf(record.value))) {
        // Already saved there: nothing to put back.
        drafts.forget([record]);
        continue;
      }
      // What was typed goes to the copy's own slot, with the copy's option ids.
      const intoCopy = (value: unknown): unknown => {
        if (!isQuestion(value) || !Array.isArray(value.options)) return value;
        return {
          ...value,
          options: value.options.map((option, index) => ({
            ...option,
            id: saved.options[index]?.id,
          })),
        };
      };
      const path = `${prefix}${copy.id}`;
      drafts.moveKept(record, {
        path,
        label: `Question ${questions.indexOf(copy) + 1}`,
        value: intoCopy(record.value),
        base: intoCopy(record.base),
        trail: (record.trail ?? []).map(intoCopy),
      });
      resolveAgain(path);
      openQuestion(copy);
      return;
    }
  }, [
    drafts,
    enabled,
    kept,
    openQuestion,
    openQuestionId,
    questions,
    quizId,
    resolveAgain,
    settled,
  ]);
}
