import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { Trash } from "@phosphor-icons/react/Trash";
import { X } from "@phosphor-icons/react/X";
import { ThemedSelect } from "../../ThemedSelect";
import { ElevatedCard } from "../../components/ElevatedCard";
import { type QuizAuthoring } from "./useQuizAuthoring";

/** Top Header Card with Quiz Selector and Back Action (the classic look). */
export function QuizClassicHeader({ authoring }: { authoring: QuizAuthoring }) {
  // A local, so the visibility switch's callback keeps its narrowing.
  const quizId = authoring.quizId;
  // Refs from the hook, written in the quiz picker below.
  const { hasExplicitlyDeletedOrDetachedRef, lastLoadedQuizIdRef } = authoring;
  return (
    <ElevatedCard
      as="div"
      className="le-card px-2.5 py-2 sm:p-5 @max-2xl/quiz-panel:px-2.5 @max-2xl/quiz-panel:py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {authoring.onBack ? (
            <button
              type="button"
              onClick={authoring.onBack}
              aria-label="Back to quizzes"
              className="rounded-lg p-1.5 sm:p-2 text-(--muted) hover:bg-(--hover) hover:text-(--text) transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft size={18} weight="bold" />
            </button>
          ) : null}
          <div className="min-w-0">
            {authoring.forNote ? null : (
              <p className="text-[0.65rem] sm:text-[0.68rem] font-bold uppercase tracking-[0.18em] text-(--accent-ink,var(--accent))">
                Quiz builder
              </p>
            )}
            <h2 className="mt-0.5 text-base sm:text-2xl @max-2xl/quiz-panel:text-base font-bold tracking-tight text-(--text) truncate">
              {authoring.quizTitle || authoring.lessonTitle || "Untitled quiz"}
            </h2>
            <p className="mt-0.5 text-xs text-(--muted) hidden sm:block @max-2xl/quiz-panel:hidden">
              Build questions, set scoring, and publish versions for course
              delivery.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0 @max-2xl/quiz-panel:shrink">
          {authoring.quizzes.isLoading && !authoring.forNote ? (
            <span role="status" aria-label="Loading quizzes">
              <LoadingSpinnerIcon size={18} />
            </span>
          ) : authoring.quizOptions.length > 0 && !authoring.forNote ? (
            // A note's quiz panel shows only the quiz its block links.
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="text-xs font-semibold text-(--muted) hidden md:inline @max-2xl/quiz-panel:hidden">
                Active quiz:
              </span>
              <div className="w-36 sm:w-52 @max-2xl/quiz-panel:w-36">
                <ThemedSelect
                  value={authoring.quizId ?? ""}
                  onValueChange={(val) => {
                    if (authoring.onSelectQuiz) {
                      if (val && val !== authoring.quizId)
                        authoring.onSelectQuiz(val);
                      return;
                    }
                    hasExplicitlyDeletedOrDetachedRef.current = false;
                    authoring.resetEditor();
                    authoring.setQuizId(val || null);
                    if (!val) {
                      lastLoadedQuizIdRef.current = null;
                      authoring.setQuizTitle(authoring.lessonTitle ?? "");
                      authoring.setDescription("");
                      authoring.setInstructions("");
                    }
                  }}
                  options={authoring.quizOptions}
                  searchable
                  searchPlaceholder="Search quizzes..."
                  defaultLimit={5}
                  ariaLabel="Select active quiz"
                  triggerClassName="!h-8.5 sm:!h-9 !rounded-[8px] sm:!rounded-[9px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--surface-strong)_70%,var(--canvas))] !px-2.5 sm:!px-3 !text-xs sm:!text-sm !font-semibold !text-(--text) shadow-[var(--card-compact-shadow)] hover:!border-[color-mix(in_srgb,var(--text)_25%,transparent)]"
                />
              </div>
            </div>
          ) : null}

          {quizId && authoring.quiz.data && authoring.publishesQuizzes ? (
            // Learners see a quiz only when it is published (and its
            // course's quizzes are: Extras > Notifications and quizzes).
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="text-xs font-semibold text-(--muted) hidden md:inline @max-2xl/quiz-panel:hidden">
                Visibility:
              </span>
              <div className="w-34 sm:w-40">
                <ThemedSelect
                  value={
                    authoring.quiz.data.status === "published"
                      ? "published"
                      : "draft"
                  }
                  onValueChange={(val) => {
                    if (val !== "draft" && val !== "published") return;
                    if (val === authoring.quiz.data?.status) return;
                    authoring.setQuizStatus.mutate({
                      id: quizId,
                      status: val,
                    });
                  }}
                  options={[
                    ["published", "Published"],
                    ["draft", "Draft (Hidden)"],
                  ]}
                  disabled={authoring.setQuizStatus.isPending}
                  ariaLabel="Quiz visibility"
                  triggerClassName="!h-8.5 sm:!h-9 !rounded-[8px] sm:!rounded-[9px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--surface-strong)_70%,var(--canvas))] !px-2.5 sm:!px-3 !text-xs sm:!text-sm !font-semibold !text-(--text) shadow-[var(--card-compact-shadow)] hover:!border-[color-mix(in_srgb,var(--text)_25%,transparent)]"
                />
              </div>
            </div>
          ) : null}

          {authoring.assignment &&
            Boolean(authoring.courseId && authoring.lessonId) &&
            authoring.editsSettings && (
              <button
                type="button"
                onClick={() => authoring.setShowDetachConfirm(true)}
                disabled={
                  authoring.deleteAssignmentMutation.isPending ||
                  authoring.deleteQuizMutation.isPending
                }
                className="h-8.5 sm:h-9 px-3 sm:px-3.5 inline-flex items-center justify-center gap-1.5 rounded-[8px] sm:rounded-[9px] border border-[color-mix(in_srgb,var(--text)_20%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_85%,var(--canvas))] text-xs sm:text-sm font-semibold text-(--text) hover:bg-[color-mix(in_srgb,var(--surface)_100%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_35%,transparent)] shadow-[var(--card-compact-shadow)] transition-all cursor-pointer disabled:pointer-events-none disabled:opacity-40"
                title="Detach quiz from this lesson"
              >
                <X
                  size={14}
                  weight="bold"
                  className="shrink-0 text-(--muted)"
                />
                <span>Detach</span>
              </button>
            )}

          {authoring.deletesQuizzes && !authoring.forNote && (
            <button
              type="button"
              onClick={() => authoring.setShowDeleteConfirm(true)}
              disabled={
                !authoring.quizId ||
                authoring.deleteQuizMutation.isPending ||
                authoring.deleteAssignmentMutation.isPending
              }
              className="h-8.5 sm:h-9 px-3 sm:px-3.5 inline-flex items-center justify-center gap-1.5 rounded-[8px] sm:rounded-[9px] border border-(--danger) bg-red-600/10 text-xs sm:text-sm font-semibold text-(--danger) hover:bg-red-600 hover:text-white hover:border-red-600 shadow-[var(--card-compact-shadow)] transition-all cursor-pointer disabled:pointer-events-none disabled:opacity-40"
              title={
                authoring.quizId
                  ? "Permanently delete this quiz"
                  : "No quiz loaded to delete"
              }
            >
              <Trash size={14} weight="bold" className="shrink-0" />
              <span>Delete quiz</span>
            </button>
          )}
        </div>
      </div>
    </ElevatedCard>
  );
}
