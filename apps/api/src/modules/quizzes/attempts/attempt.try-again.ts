import { cleanQuizTextAnswer, type QuizResponseValue } from "@veolms/contracts";
import type { QuizGradeSource } from "@veolms/database";
import {
  WRITTEN_LEVELS,
  writtenPoints,
  type WrittenLevel,
} from "../grading/written-scoring.ts";
import { hasQuizAnswer } from "../shared/quiz.grading.ts";

/**
 * The rules for filling a new try with the last one's answers, kept free of
 * the database so they can be tested on their own.
 */

export const normaliseOptionText = (text: string) =>
  text.trim().replace(/\s+/gu, " ");

/**
 * Another version turned the question into another type (single to multiple
 * choice, say), so its earlier answer and AI mark no longer fit it. The old
 * type is left out only where there is nothing to compare.
 */
export const questionTypeChanged = (input: {
  sameVersion: boolean;
  oldQuestionType?: string;
  questionType: string;
}) =>
  !input.sameVersion &&
  input.oldQuestionType !== undefined &&
  input.oldQuestionType !== input.questionType;

/** New question id -> the old question it came from, through the lineage. */
export function matchAcrossVersions(
  newQuestionIds: readonly string[],
  lineage: readonly { question_id: string; ancestor_id: string }[],
  oldQuestionIds: ReadonlySet<string>,
): Map<string, string> {
  const matched = new Map<string, string>();
  for (const id of newQuestionIds) {
    const ancestor = lineage.find(
      (row) => row.question_id === id && oldQuestionIds.has(row.ancestor_id),
    );
    if (ancestor) matched.set(id, ancestor.ancestor_id);
  }
  return matched;
}

/**
 * The answer to put in the new try, or null to leave the question blank.
 * Options of another quiz version match by text; anything unclear stays blank.
 */
export function carryAnswer(input: {
  questionType: string;
  /** The matched old question's type; left out, it is not compared. */
  oldQuestionType?: string;
  sameVersion: boolean;
  old: QuizResponseValue;
  oldOptions: readonly { id: string; text: string }[];
  newOptions: readonly { id: string; text: string }[];
}): QuizResponseValue | null {
  const { old } = input;
  if (!hasQuizAnswer(old)) return null;
  if (questionTypeChanged(input)) return null;
  // The question's type may have changed between versions: copy only an answer of its kind.
  if (input.questionType === "short_answer") {
    return old.textResponse?.trim() ? old : null;
  }
  const picks = old.selectedOptionIds;
  if (picks.length === 0) return null;
  if (picks.length > 1 && input.questionType !== "multiple_choice") return null;
  if (input.sameVersion) return old;

  const newIdByText = new Map<string, string>();
  for (const option of input.newOptions) {
    const text = normaliseOptionText(option.text);
    if (newIdByText.has(text)) return null; // two options read the same
    newIdByText.set(text, option.id);
  }
  const selectedOptionIds: string[] = [];
  for (const id of picks) {
    const oldOption = input.oldOptions.find((option) => option.id === id);
    const newId =
      oldOption && newIdByText.get(normaliseOptionText(oldOption.text));
    if (!newId) return null;
    selectedOptionIds.push(newId);
  }
  // Two old picks that read the same must not become one option twice.
  if (new Set(selectedOptionIds).size !== selectedOptionIds.length) return null;
  return { selectedOptionIds };
}

/**
 * New question ids that did not earn full marks last time. With no answer
 * rows at all (an imported try) nothing is marked; otherwise a missing row
 * counts as 0 marks.
 */
export function wrongLastTime(input: {
  matched: ReadonlyMap<string, string>;
  oldPoints: ReadonlyMap<string, number>;
  oldAnswers: readonly { question_id: string; points_awarded: number | null }[];
}): string[] {
  if (input.oldAnswers.length === 0) return [];
  const awarded = new Map(
    input.oldAnswers.map((row) => [row.question_id, row.points_awarded]),
  );
  return [...input.matched]
    .filter(([, oldId]) => {
      const marks = awarded.has(oldId) ? awarded.get(oldId) : 0;
      return marks !== null && (marks ?? 0) < (input.oldPoints.get(oldId) ?? 0);
    })
    .map(([newId]) => newId);
}

/**
 * Whether a matched question still asks the same thing. The prompt and the
 * explanation (the AI's reference answer) decide what a written answer is
 * worth, so an earlier AI mark may cross to a new quiz version only when both
 * read the same. In the same version the question cannot have changed.
 */
export function questionTextUnchanged(input: {
  sameVersion: boolean;
  old: { prompt?: string | null; explanation?: string | null };
  current: { prompt?: string | null; explanation?: string | null };
}): boolean {
  if (input.sameVersion) return true;
  // Inner spaces count: they change what a prompt like `"a  b"` asks.
  const same = (a?: string | null, b?: string | null) =>
    (a ?? "").replace(/\r\n?/g, "\n").trim() ===
    (b ?? "").replace(/\r\n?/g, "\n").trim();
  return (
    same(input.old.prompt, input.current.prompt) &&
    same(input.old.explanation, input.current.explanation)
  );
}

/**
 * An earlier AI verdict for the same written text, marked on the question's
 * points now, so the AI is not asked again. Rule and key grades are cheap
 * and simply graded again. Across quiz versions it stands only while the
 * question is unchanged (`questionUnchanged`, true when left out).
 */
export function keptWrittenGrade(input: {
  currentText: string;
  earlier: {
    response_value: unknown;
    points_awarded: number | null;
    is_correct: boolean | null;
    grade_source: QuizGradeSource | null;
    ai_score: number | null;
    ai_confidence: number | null;
    ai_feedback: string | null;
    ai_unsure: boolean;
  };
  points: number;
  questionUnchanged?: boolean;
}): {
  pointsAwarded: number;
  isCorrect: boolean;
  gradeSource: QuizGradeSource;
  ai: {
    ai_score: number | null;
    ai_confidence: number | null;
    ai_feedback: string | null;
    ai_unsure: boolean;
  };
} | null {
  const { earlier, points } = input;
  if (
    input.questionUnchanged === false ||
    earlier.points_awarded === null ||
    earlier.grade_source !== "ai"
  ) {
    return null;
  }
  const before = (earlier.response_value as QuizResponseValue | null)
    ?.textResponse;
  if (
    cleanQuizTextAnswer(input.currentText) !== cleanQuizTextAnswer(before ?? "")
  ) {
    return null;
  }
  const level = earlier.ai_score;
  if (!WRITTEN_LEVELS.some((valid) => valid === level)) return null;
  return {
    pointsAwarded: writtenPoints(points, level as WrittenLevel),
    // The same text got the same verdict; a mostly right answer is correct
    // without full marks, and a 0-point question is never judged by marks.
    isCorrect: earlier.is_correct === true,
    gradeSource: "ai",
    ai: {
      ai_score: earlier.ai_score,
      ai_confidence: earlier.ai_confidence,
      ai_feedback: earlier.ai_feedback,
      ai_unsure: earlier.ai_unsure,
    },
  };
}
