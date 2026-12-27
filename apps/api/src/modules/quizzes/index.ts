// Public entry point of the quizzes module for other modules.
export {
  createQuizCompletionService,
  type QuizCompletionService,
} from "./attempts/quiz-completion.service.ts";
export { checkNoteQuestion, loadNoteQuiz } from "./notes/note-quiz.service.ts";
export { listNoteQuizOptions, noteQuizLinks } from "./notes/note-quiz.links.ts";
export { noteQuizProblem } from "./notes/note-quiz.service.ts";
// Used by the courses module: what uses a quiz or a question, asked before
// either is deleted.
export {
  countLessonQuizzes,
  questionUses,
  quizUses,
} from "./authoring/quiz-uses.ts";
