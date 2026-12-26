import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { ThingUses } from "@veolms/contracts";
import { useEffect, useState } from "react";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import type { DeleteQuestion } from "./types";
import { deleteIsRefused, usesLines } from "./usesLines";

interface DeleteConfirmDialogProps {
  /** The question asked; nothing shows while it is null. */
  question: DeleteQuestion | null;
  onAnswer: (yes: boolean) => void;
}

/** What the question's `uses` answered, for that question only. */
type UsesAnswer =
  | { question: DeleteQuestion; uses: ThingUses }
  | { question: DeleteQuestion; failed: true };

/**
 * The question at the click: "Delete this quiz?" with Delete / Cancel. Under
 * the name it says what uses the thing, once that is known; a lab learners
 * have work in shows Close only.
 */
export function DeleteConfirmDialog({
  question,
  onAnswer,
}: DeleteConfirmDialogProps) {
  const [answer, setAnswer] = useState<UsesAnswer | null>(null);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ask = question?.uses;
    if (!question || !ask) return undefined;
    let current = true;
    ask().then(
      (uses) => {
        if (current) setAnswer({ question, uses });
      },
      () => {
        if (current) setAnswer({ question, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [question, attempt]);

  // An answer for an earlier question shows nothing.
  const known = answer?.question === question ? answer : null;
  const uses = known && "uses" in known ? known.uses : null;
  const lines = question && uses ? usesLines(question.kind, uses) : [];
  const refused =
    question !== null && uses !== null
      ? deleteIsRefused(question.kind, uses)
      : false;

  return (
    <ConfirmActionModal
      id="page-save-delete-confirm"
      isOpen={question !== null}
      onClose={() => onAnswer(false)}
      onConfirm={() => onAnswer(true)}
      icon={Trash}
      title={
        question?.kind === "notes"
          ? "Delete these notes?"
          : `Delete this ${question?.kind ?? ""}?`
      }
      description={
        <>
          <strong className="block font-semibold break-words text-(--text)">
            {question?.name}
          </strong>
          {question?.detail ? (
            <span className="mt-1 block">{question.detail}</span>
          ) : null}
          {question?.uses && !known ? (
            <span role="status" className="mt-1 block">
              Checking what uses it…
            </span>
          ) : null}
          {lines.map((line) => (
            <span key={line} className="mt-1 block">
              {line}
            </span>
          ))}
          {known && "failed" in known ? (
            <span className="mt-1 block">
              {"Couldn't check what uses it."}{" "}
              <button
                type="button"
                onClick={() => {
                  setAnswer(null);
                  setAttempt((count) => count + 1);
                }}
                className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-(--accent) hover:underline"
              >
                Check again
              </button>
            </span>
          ) : null}
        </>
      }
      cancelLabel={refused ? "Close" : "Cancel"}
      confirmLabel="Delete"
      pendingLabel="Delete"
      tone="danger"
      cancelOnly={refused}
      // Not before the answer is known, as the question this replaced.
      confirmDisabled={
        question?.uses !== undefined &&
        (known === null || (known !== null && "failed" in known))
      }
    />
  );
}
