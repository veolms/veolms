import { QuizAiWriter } from "../ai/QuizAiTools";
import type { QuizAuthoring } from "./useQuizAuthoring";

/** "Write questions with AI" for this quiz; nothing where AI is not offered. */
export function QuizAiWriterBlock({ authoring }: { authoring: QuizAuthoring }) {
  return authoring.aiAvailable &&
    authoring.effectiveCourseId &&
    authoring.effectiveLessonId ? (
    <QuizAiWriter
      courseId={authoring.effectiveCourseId}
      lessonId={authoring.effectiveLessonId}
      questions={authoring.editableQuestions}
      // A quiz on no lesson yet is not there after a reload.
      staysOnLesson={
        Boolean(authoring.quizId) &&
        (authoring.forNote || authoring.assignment?.quizId === authoring.quizId)
      }
      onResult={(result) => void authoring.addAiQuestions(result)}
    />
  ) : null;
}
