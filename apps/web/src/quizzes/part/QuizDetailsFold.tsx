import type { ReactNode } from "react";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";

/**
 * "Quiz details", folded by default: the description and the instructions
 * learners read before they start.
 */
export function QuizDetailsFold({ children }: { children: ReactNode }) {
  return (
    <details className={`group mt-6.5 border-t ${LESSON_EDITOR_HAIRLINE}`}>
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-lg py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={16}
          weight="bold"
          aria-hidden="true"
          className="shrink-0 text-(--muted) transition-transform duration-240 ease-(--lesson-editor-ease) group-open:rotate-90 motion-reduce:transition-none"
        />
        <strong className="text-[0.94rem] font-bold text-(--text)">
          Quiz details
        </strong>
        <span className="text-[0.8125rem] text-(--muted)">
          Description and instructions for learners
        </span>
      </summary>
      <div className="grid gap-3.5 pb-2">{children}</div>
    </details>
  );
}
