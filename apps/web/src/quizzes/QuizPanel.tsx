import { lazy, Suspense, type ReactNode } from "react";

import { LoadError } from "../components/LoadError";
import { useSidePanel } from "../components/SidePanel";
import { EditorDraftsProvider, KeptWorkNotice } from "../editing/drafts";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import { useQuiz } from "../services/quizzes";
import { QuizAuthoringLoadingSkeleton } from "./QuizAuthoringLoadingSkeleton";

const QuizAuthoringPanel = lazy(() =>
  import("./QuizAuthoringPanel").then((module) => ({
    default: module.QuizAuthoringPanel,
  })),
);

/**
 * A menu goes one step back in the history as it closes, to take away its
 * Back entry. An address changed before that would be stepped back over too.
 */
function afterMenuBackEntry(then: () => void) {
  const finish = () => {
    window.removeEventListener("popstate", finish);
    window.clearTimeout(fallbackTimer);
    window.setTimeout(then, 0);
  };
  const fallbackTimer = window.setTimeout(finish, 1000);
  window.addEventListener("popstate", finish);
}

/** One quiz's editor, in the side panel of the Quizzes page. */
export function QuizPanel({
  quizId,
  onSelectQuiz,
  header,
}: {
  quizId: string;
  onSelectQuiz: (quizId: string) => void;
  /** The panel's top row and what leads back. */
  header: ReactNode;
}) {
  const { close } = useSidePanel();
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
      {header}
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
                afterMenuBackEntry(() =>
                  beneathBackEntry(() => onSelectQuiz(id)),
                )
              }
            />
          </Suspense>
        )}
      </div>
    </EditorDraftsProvider>
  );
}
