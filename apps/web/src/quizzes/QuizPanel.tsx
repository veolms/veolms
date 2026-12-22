import { lazy, Suspense } from "react";

import { LoadError } from "../components/LoadError";
import { SidePanelHeader, useSidePanel } from "../components/SidePanel";
import { EditorDraftsProvider, KeptWorkNotice } from "../editing/drafts";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import { useQuiz } from "../services/quizzes";
import { QuizAuthoringLoadingSkeleton } from "./QuizAuthoringLoadingSkeleton";

const QuizAuthoringPanel = lazy(() =>
  import("./QuizAuthoringPanel").then((module) => ({
    default: module.QuizAuthoringPanel,
  })),
);

/** One quiz, edited in the side panel of the Quizzes page. */
export function QuizPanel({
  quizId,
  onSelectQuiz,
}: {
  quizId: string;
  onSelectQuiz: (quizId: string) => void;
}) {
  const { close, variant } = useSidePanel();
  const quiz = useQuiz(quizId);

  return (
    // The quiz has no course or lesson here: what is typed is kept under the
    // quiz, as a page of its own.
    <EditorDraftsProvider
      key={quizId}
      page="lesson"
      courseId="quizzes"
      lessonId={quizId}
    >
      <SidePanelHeader title="Quiz" />
      <KeptWorkNotice thing="quiz" />
      <div className="@container/quiz-panel min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-5 pb-6 max-sm:px-2.5">
        {quiz.isError && !quiz.data ? (
          <LoadError
            subject="this quiz"
            error={quiz.error}
            onRetry={() => void quiz.refetch()}
          />
        ) : (
          <Suspense fallback={<QuizAuthoringLoadingSkeleton />}>
            <QuizAuthoringPanel
              saveMode="self"
              initialQuizId={quizId}
              onQuizDeleted={close}
              onSelectQuiz={(id) =>
                variant === "desktop"
                  ? onSelectQuiz(id)
                  : beneathBackEntry(() => onSelectQuiz(id))
              }
            />
          </Suspense>
        )}
      </div>
    </EditorDraftsProvider>
  );
}
