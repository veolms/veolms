// Public entry point of the quizzes module for other modules.
export {
  createQuizCompletionService,
  type QuizCompletionService,
} from "./attempts/quiz-completion.service.ts";
export { checkNoteQuestion, loadNoteQuiz } from "./notes/note-quiz.service.ts";
