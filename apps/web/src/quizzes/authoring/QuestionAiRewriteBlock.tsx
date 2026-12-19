import { QuizQuestionAiRewrite } from "../ai/QuizAiTools";
import type { QuizAuthoring } from "./useQuizAuthoring";

/** "Rewrite with AI" for the open question; nothing where AI is not offered. */
export function QuestionAiRewriteBlock({
  authoring,
  endUndo,
}: {
  authoring: QuizAuthoring;
  /** A new explanation from the rewrite ends the Undo of a removed one. */
  endUndo: () => void;
}) {
  return authoring.aiAvailable &&
    authoring.editsQuestions &&
    authoring.effectiveCourseId &&
    authoring.effectiveLessonId ? (
    <QuizQuestionAiRewrite
      courseId={authoring.effectiveCourseId}
      lessonId={authoring.effectiveLessonId}
      question={{
        questionType: authoring.questionType,
        prompt: authoring.prompt,
        points: authoring.points,
        explanation: authoring.explanation || null,
        options: authoring.options.map((option, position) => ({
          text: option.text,
          isCorrect: option.isCorrect,
          position,
        })),
      }}
      onResult={(next) => {
        const nextOptions = next.options.map((option) => ({
          text: option.text,
          isCorrect: option.isCorrect,
          feedback: "",
        }));
        const nextCategory = next.category ?? null;
        authoring.setQuestionType(next.questionType);
        authoring.setPrompt(next.prompt);
        authoring.setExplanation(next.explanation ?? "");
        // A new explanation from the rewrite ends the Undo.
        endUndo();
        authoring.setOptions(nextOptions);
        authoring.setCategory(nextCategory);
        authoring.setAiRevision((value) => value + 1);
        authoring.scheduleAutoSaveQuestion(
          next.questionType,
          nextOptions,
          next.prompt,
          undefined,
          next.explanation ?? "",
          { category: nextCategory },
        );
      }}
    />
  ) : null;
}
