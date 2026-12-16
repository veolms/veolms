import type { NoteQuizCheckResponse } from "@veolms/contracts";
import { gradeQuizQuestion } from "../shared/quiz.grading.ts";

/**
 * What one checked question tells the learner. Right: the question's
 * explanation. Wrong: the reason on the first wrong option picked (by option
 * position), or null when it has none. Only right options picked, with some
 * right option left out: `missedRight`, and no reason.
 */
export function noteQuestionVerdict(input: {
  questionType: string;
  explanation: string | null;
  options: {
    id: string;
    isCorrect: boolean;
    feedback: string | null;
    position: number;
  }[];
  pickedIds: readonly string[];
}): NoteQuizCheckResponse {
  const { isCorrect } = gradeQuizQuestion({
    questionType: input.questionType,
    points: 1,
    selectedOptionIds: input.pickedIds,
    correctOptionIds: input.options.filter((o) => o.isCorrect).map((o) => o.id),
  });
  if (isCorrect) {
    return { correct: true, reason: input.explanation, missedRight: false };
  }
  const picked = new Set(input.pickedIds);
  const wrongPicks = input.options
    .filter((o) => picked.has(o.id) && !o.isCorrect)
    .sort((a, b) => a.position - b.position);
  const first = wrongPicks[0];
  if (!first) return { correct: false, reason: null, missedRight: true };
  return { correct: false, reason: first.feedback, missedRight: false };
}
