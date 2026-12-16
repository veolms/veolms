import type { ReactNode } from "react";
import { CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { Button } from "../../components/Button";
import type { QuizAuthoring } from "./useQuizAuthoring";

/** Publishes the quiz's saved edits ("Publish changes" and its kin). */
export function PublishChangesButton({
  authoring,
  label,
  onClick = authoring.publishChanges,
  disabled,
  pending,
  icon,
  busyLabel = "Publishing...",
}: {
  authoring: QuizAuthoring;
  label: string;
  onClick?: () => void;
  /** Held back for another reason (nothing waits to be published). */
  disabled?: boolean;
  /** Its own steps are under way (otherwise: publishing changes). */
  pending?: boolean;
  icon?: ReactNode;
  busyLabel?: string;
}) {
  const busy = pending ?? authoring.publishingChanges;
  return (
    <Button
      onClick={onClick}
      disabled={
        busy || !authoring.editableQuestions.length || Boolean(disabled)
      }
      className="h-9.5 sm:h-10 px-4 sm:px-5 font-semibold text-xs sm:text-sm"
    >
      {busy ? (
        <>
          <CircleNotch size={15} className="animate-spin" />
          {busyLabel}
        </>
      ) : (
        <>
          {icon}
          {label}
        </>
      )}
    </Button>
  );
}
