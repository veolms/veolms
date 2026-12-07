import type { QuizWrittenGrade } from "@veolms/contracts";

/** How the AI judged a written answer, in the learner's words. */
export const WRITTEN_GRADE_LABEL: Record<QuizWrittenGrade["label"], string> = {
  correct: "Correct",
  mostly_correct: "Mostly correct",
  partly_correct: "Partly correct",
  incorrect: "Incorrect",
};

/** Said once under the answers when any was scored by AI. */
export const WRITTEN_BY_AI_NOTE = "Written answers are scored by AI.";
