import { Trash } from "@phosphor-icons/react/Trash";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { X } from "@phosphor-icons/react/X";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { CAUTION_TEXT } from "./quizAuthoringModel";
import { type QuizAuthoring } from "./useQuizAuthoring";

/** A held-back save or publish, and a refused one. */
export function QuizAlerts({ authoring }: { authoring: QuizAuthoring }) {
  return (
    <>
      {authoring.unfinishedNotice ? (
        <div
          role="alert"
          className={`flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-xl border border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,transparent)] text-xs sm:text-sm font-medium ${CAUTION_TEXT}`}
        >
          <div className="flex items-center gap-2">
            <WarningCircle size={16} className="shrink-0" />
            <span>{authoring.unfinishedNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => authoring.setUnfinishedQuestion(null)}
            className="flex size-6 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-[color-mix(in_srgb,#f59e0b_18%,transparent)] cursor-pointer"
            aria-label="Dismiss notice"
            title="Dismiss notice"
          >
            <X size={14} weight="bold" />
          </button>
        </div>
      ) : null}

      {authoring.errorMessage ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs sm:text-sm text-rose-500 font-medium"
        >
          <div className="flex items-center gap-2">
            <WarningCircle size={16} className="shrink-0" />
            <span>Unable to save quiz changes: {authoring.errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              authoring.create.reset();
              authoring.addQuestion.reset();
              authoring.updateQuestion.reset();
              authoring.deleteQuestion.reset();
              authoring.deleteQuizMutation.reset();
              authoring.deleteAssignmentMutation.reset();
              authoring.publish.reset();
              authoring.assign.reset();
              authoring.updateAssignment.reset();
              authoring.updateQuiz.reset();
            }}
            className="flex size-6 shrink-0 items-center justify-center rounded-lg hover:bg-rose-500/20 text-rose-500 transition-colors cursor-pointer"
            aria-label="Dismiss error"
            title="Dismiss error"
          >
            <X size={14} weight="bold" />
          </button>
        </div>
      ) : null}
    </>
  );
}

export function QuizConfirmModals({ authoring }: { authoring: QuizAuthoring }) {
  return (
    <>
      <ConfirmActionModal
        id={`delete-quiz-confirm-modal${authoring.modalIdSuffix}`}
        isOpen={authoring.showDeleteConfirm}
        isPending={authoring.deleteQuizMutation.isPending}
        onClose={() => authoring.setShowDeleteConfirm(false)}
        onConfirm={authoring.handleDeleteQuiz}
        icon={Trash}
        title="Delete this Quiz?"
        description={
          <div className="space-y-2 text-xs sm:text-sm text-(--muted)">
            <p>
              Are you sure you want to permanently delete{" "}
              <strong className="font-semibold text-(--text)">
                &quot;{authoring.quizTitle || "Untitled Quiz"}&quot;
              </strong>
              ?
            </p>
            <p className="text-rose-500 font-medium">
              This will remove all questions and unassign this quiz from any
              attached lessons. This action cannot be undone.
            </p>
            {authoring.deleteQuizMutation.isError && (
              <p className="text-red-400 font-medium pt-1">
                Failed to delete:{" "}
                {authoring.deleteQuizMutation.error?.message ||
                  "Something went wrong."}
              </p>
            )}
          </div>
        }
        cancelLabel="Cancel"
        confirmLabel="Yes, Delete Quiz"
        pendingLabel="Deleting quiz..."
        tone="danger"
      />

      <ConfirmActionModal
        id={`detach-quiz-assignment-modal${authoring.modalIdSuffix}`}
        isOpen={authoring.showDetachConfirm}
        isPending={authoring.deleteAssignmentMutation.isPending}
        onClose={() => authoring.setShowDetachConfirm(false)}
        onConfirm={authoring.handleDetachAssignment}
        icon={Trash}
        title="Detach Quiz from this Lesson?"
        description={
          <div className="space-y-2 text-xs sm:text-sm text-(--muted)">
            <p>
              Are you sure you want to detach{" "}
              <strong className="font-semibold text-(--text)">
                &quot;{authoring.quizTitle || "Untitled Quiz"}&quot;
              </strong>{" "}
              from this lesson?
            </p>
            <p>
              The quiz will remain safely in your quiz library and can be
              re-assigned to any lesson later.
            </p>
            {authoring.deleteAssignmentMutation.isError && (
              <p className="text-red-400 font-medium pt-1">
                Failed to detach:{" "}
                {authoring.deleteAssignmentMutation.error?.message ||
                  "Something went wrong."}
              </p>
            )}
          </div>
        }
        cancelLabel="Cancel"
        confirmLabel="Detach from Lesson"
        pendingLabel="Detaching..."
        tone="danger"
      />
    </>
  );
}
