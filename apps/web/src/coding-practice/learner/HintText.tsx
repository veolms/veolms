import {
  HINT_NOT_SENT,
  type CodingHint,
  type CodingLesson,
} from "@veolms/contracts";
import { useEffect, useRef } from "react";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import { useCodingHints } from "../../services/coding-practice";
import { PracticeMarkdown } from "../shared/PracticeMarkdown";

/**
 * An opened hint. Its text comes after the submit that opened it; where it
 * did not arrive, showing the hint asks for it again.
 */
export function HintText({
  lesson,
  hint,
  label,
}: {
  lesson: CodingLesson;
  hint: CodingHint;
  label: string;
}) {
  const { mutate, isPending, isIdle, error } = useCodingHints(lesson);
  const asked = useRef(false);
  const here = hint.body !== HINT_NOT_SENT;
  useEffect(() => {
    if (here || asked.current) return;
    asked.current = true;
    mutate();
  }, [here, mutate]);
  if (here) return <PracticeMarkdown text={hint.body} label={label} />;
  if (isPending || isIdle)
    return (
      <p role="status" aria-label={`Opening ${label}`}>
        <LoadingSpinnerIcon size={16} />
      </p>
    );
  return (
    <p role="alert" className="text-sm text-(--text-secondary)">
      {error ? getApiError(error).message : "This hint did not arrive."}{" "}
      <button
        type="button"
        onClick={() => mutate()}
        className="cursor-pointer border-0 bg-transparent p-0 text-sm! font-semibold! text-(--text) underline"
      >
        Try again
      </button>
    </p>
  );
}
