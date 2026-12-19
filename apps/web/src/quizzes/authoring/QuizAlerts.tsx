import { Trash } from "@phosphor-icons/react/Trash";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { X } from "@phosphor-icons/react/X";
import { Notice } from "../../components/lesson-editor/Notice";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { ToastNotification } from "../../ToastNotification";
import { type QuizAuthoring } from "./useQuizAuthoring";

/** A held-back save or publish, and a refused one. */
export function QuizAlerts({ authoring }: { authoring: QuizAuthoring }) {
  return (
    <>
      {authoring.unfinishedNotice ? (
        <div role="alert" className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Notice title="Not finished yet">
              {authoring.unfinishedNotice}
            </Notice>
          </div>
          <button
            type="button"
            onClick={() => authoring.setUnfinishedQuestion(null)}
            className="flex size-8 max-sm:size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            aria-label="Dismiss notice"
            title="Dismiss notice"
          >
            <X size={14} weight="bold" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {authoring.nameNotice ? (
        <p
          role="alert"
          className="m-0 text-[0.8rem] font-medium text-(--danger)"
        >
          {authoring.nameNotice}
        </p>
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
            onClick={authoring.dismissErrors}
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

/**
 * Who has taken the quiz, in the words of both dialogs; empty when nobody has
 * or the count is not known (the dialog then says so, see `unknownCount`).
 */
function attemptsWarning(count: number | null, action: string) {
  return count !== null && count > 0
    ? `${count} learner${count === 1 ? " has" : "s have"} taken this quiz${action}`
    : "";
}

/** The plain line shown in place of the learner line while the count is unknown. */
function unknownCountLine(failed: boolean) {
  return failed
    ? "We could not check whether learners have taken this quiz. Close this box and try again."
    : "Checking how many learners have taken this quiz...";
}

/**
 * The dialog's text as separate lines, so the warning is not lost in a block:
 * the question, the learner warning (stronger, with a yellow dot), and a
 * quiet last line. Spans, since the dialog puts all of it inside one <p>.
 */
function ConfirmLines({
  question,
  warning,
  quiet,
}: {
  question: React.ReactNode;
  warning: string;
  quiet: string;
}) {
  return (
    <>
      <span className="block">{question}</span>
      {warning ? (
        <span className="mt-3 flex items-start gap-2.5 font-medium text-(--text)">
          <span
            aria-hidden="true"
            className="mt-2 size-2 shrink-0 rounded-full bg-amber-500"
          />
          <span>{warning}</span>
        </span>
      ) : null}
      <span className="mt-3 block text-(--muted)">{quiet}</span>
    </>
  );
}

/** A refused delete or take-off, full size, for inside the dialog's text. */
function DialogError({ message }: { message: string }) {
  return (
    <span
      role="alert"
      className="mt-3 block text-sm leading-6 font-medium text-(--danger)"
    >
      {message}
    </span>
  );
}

export function QuizConfirmModals({ authoring }: { authoring: QuizAuthoring }) {
  if (authoring.saveMode === "page") return null;
  const taken = authoring.learnerAttemptCount;
  const unknown = taken === null;
  const unknownLine = unknownCountLine(authoring.quiz.isError);
  const quizName = (
    <strong className="font-semibold text-(--text)">
      &quot;{authoring.quizTitle || "Untitled Quiz"}&quot;
    </strong>
  );
  return (
    <>
      <ConfirmActionModal
        id={`delete-quiz-confirm-modal${authoring.modalIdSuffix}`}
        isOpen={authoring.showDeleteConfirm}
        isPending={authoring.deleteQuizMutation.isPending}
        onClose={() => authoring.setShowDeleteConfirm(false)}
        onConfirm={authoring.handleDeleteQuiz}
        confirmDisabled={unknown}
        icon={Trash}
        title="Delete this Quiz?"
        description={
          <>
            <ConfirmLines
              question={<>Delete {quizName}?</>}
              warning={
                unknown
                  ? unknownLine
                  : attemptsWarning(
                      taken,
                      ". Deleting it removes it for them too. Lessons they finished stay finished.",
                    )
              }
              quiet="This removes its questions and takes it off any lesson it is on. You cannot bring it back from here."
            />
            {authoring.deleteQuizMutation.isError ? (
              <DialogError
                message={`Could not delete the quiz: ${
                  authoring.deleteQuizMutation.error?.message ||
                  "Something went wrong."
                }`}
              />
            ) : null}
          </>
        }
        cancelLabel="Cancel"
        confirmLabel="Yes, Delete Quiz"
        pendingLabel="Deleting quiz..."
        tone="danger"
        emphasizedActions
      />

      <ConfirmActionModal
        id={`detach-quiz-assignment-modal${authoring.modalIdSuffix}`}
        isOpen={authoring.showDetachConfirm}
        isPending={authoring.deleteAssignmentMutation.isPending}
        onClose={() => authoring.setShowDetachConfirm(false)}
        onConfirm={authoring.handleDetachAssignment}
        confirmDisabled={unknown}
        icon={X}
        title="Take this quiz off the lesson?"
        description={
          <>
            <ConfirmLines
              question={<>Take {quizName} off this lesson?</>}
              warning={
                unknown
                  ? unknownLine
                  : attemptsWarning(
                      taken,
                      " (on any lesson it is on). Taking it off this lesson hides it here; their scores stay and lessons they finished stay finished.",
                    )
              }
              quiet="The quiz and its questions are kept. This lesson stops being a quiz lesson, and learners can no longer open the quiz from this lesson."
            />
            {authoring.deleteAssignmentMutation.isError ? (
              <DialogError
                message={`Could not take the quiz off this lesson: ${
                  authoring.deleteAssignmentMutation.error?.message ||
                  "Something went wrong."
                }`}
              />
            ) : null}
          </>
        }
        cancelLabel="Cancel"
        confirmLabel="Take quiz off lesson"
        pendingLabel="Taking it off..."
        tone="accent"
        emphasizedActions
      />

      {authoring.takenOffNotice ? (
        <ToastNotification
          message="Quiz taken off this lesson."
          type="success"
          onDismiss={() => authoring.setTakenOffNotice(false)}
        />
      ) : null}
    </>
  );
}
