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
      keepsQuestions={authoring.keepsAiQuestions}
      // A refused step is said by the quiz's own alert.
      onResult={(result) => authoring.addAiQuestions(result).catch(() => false)}
    />
  ) : null;
}
