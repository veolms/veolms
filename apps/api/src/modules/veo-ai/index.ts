// Public entry point of the VeoAI module: what the AI features (quiz today;
// notes, labs and the tool layer next) share. Features import from here.
export {
  buildLectureContext,
  vttToText,
  type LectureContext,
  type LectureContextDeps,
} from "./context/lecture-context.ts";
export { withConfusion } from "./context/confusion-text.ts";
export {
  listLiveQuizQuestions,
  type LiveQuizQuestion,
} from "./context/lesson-quiz.repository.ts";
export {
  createConfusionService,
  EMPTY_CONFUSION,
  type ConfusionService,
  type ConfusionSummary,
} from "./confusion/confusion.service.ts";
export type { ConfusionConcept } from "./confusion/signals.ts";
export type { GateIssue, GateResult } from "./gates/gate.ts";
export { checkQuizDraft, samePrompt } from "./gates/quiz-gate.ts";
export { checkQuiz } from "./tools/quiz.tools.ts";
