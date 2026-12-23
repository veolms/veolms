import { useEffect } from "react";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { useMyQuizAssignments } from "../services/quizzes";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import type { NavigateTo } from "../routing/navigation";
import { ElevatedCard } from "../components/ElevatedCard";
import { LoadError } from "../components/LoadError";

interface Props {
  assignmentId?: string;
  onNavigatePage?: NavigateTo;
}

export function QuizDirectAttemptPage({ assignmentId, onNavigatePage }: Props) {
  const assignments = useMyQuizAssignments({ enabled: Boolean(assignmentId) });
  const assignment = assignments.data?.assignments.find(
    (item) => item.id === assignmentId,
  );

  useEffect(() => {
    if (assignment && onNavigatePage) {
      // This page only forwards to the lesson, so it gives up its place in
      // the history. Left there, Back returned to it and it forwarded again.
      onNavigatePage(
        `/learn/${encodeURIComponent(assignment.courseId)}?lessonId=${encodeURIComponent(assignment.lessonId)}&view=quiz`,
        { replace: true },
      );
    }
  }, [assignment, onNavigatePage]);

  // Not loaded is not "not yours": failed, or waiting for a connection.
  if (
    assignmentId &&
    !assignments.data &&
    (assignments.errorUpdateCount > 0 || assignments.isPaused)
  ) {
    return (
      <main data-quiz-surface="" className="mx-auto w-full max-w-[1800px]">
        <ElevatedCard className="p-3.5 sm:p-7 text-(--text)">
          <LoadError
            subject="this quiz"
            error={assignments.error}
            onRetry={() => void assignments.refetch()}
            retrying={assignments.isFetching}
          />
        </ElevatedCard>
      </main>
    );
  }

  if (!assignmentId || assignments.isLoading) {
    return (
      <main data-quiz-surface="" className="mx-auto w-full max-w-[1800px]">
        <ElevatedCard className="p-3.5 sm:p-7 text-sm text-(--muted)">
          <CenteredLoadingSpinner
            label="Redirecting to lesson quiz"
            className="min-h-32 w-full"
          />
        </ElevatedCard>
      </main>
    );
  }

  if (!assignment) {
    return (
      <main data-quiz-surface="" className="mx-auto w-full max-w-[1800px]">
        <ElevatedCard className="p-3.5 sm:p-7 text-(--text)">
          <p className="text-lg font-bold">Assessment unavailable</p>
          <p className="mt-2 text-sm text-(--muted)">
            This quiz may have been removed, restricted, or is not assigned to
            your account.
          </p>
          <button
            type="button"
            onClick={() => onNavigatePage?.("/quizzes")}
            className="mt-4 sm:mt-5 inline-flex items-center gap-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-(--card-surface-raised,var(--surface-strong)) px-3.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-semibold text-(--accent-ink,var(--accent)) hover:border-(--accent)/30 transition-all cursor-pointer"
            style={{ boxShadow: "var(--card-compact-shadow)" }}
          >
            <ArrowLeft size={16} weight="bold" /> Back to quizzes
          </button>
        </ElevatedCard>
      </main>
    );
  }

  return (
    <main
      data-quiz-surface=""
      className="mx-auto grid w-full max-w-6xl gap-2.5 sm:gap-4 px-0 py-0.5 sm:p-8"
    >
      <ElevatedCard className="p-3.5 sm:p-7 text-sm text-(--muted)">
        <p className="text-sm font-medium">Opening lesson assessment…</p>
        <button
          type="button"
          onClick={() =>
            onNavigatePage?.(
              `/learn/${encodeURIComponent(assignment.courseId)}?lessonId=${encodeURIComponent(assignment.lessonId)}&view=quiz`,
            )
          }
          className="mt-3 inline-flex items-center gap-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-(--card-surface-raised,var(--surface-strong)) px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-(--accent-ink,var(--accent)) hover:border-(--accent)/30 transition-all cursor-pointer"
        >
          Go to lesson quiz
        </button>
      </ElevatedCard>
    </main>
  );
}
