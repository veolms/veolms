import type { QuizQuestionType } from "@veolms/contracts";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { IconTile } from "../../../components/lesson-editor/IconTile";
import { CHOICES, QUESTION_TYPE_LABELS } from "../../part/AddQuestionChoices";
import { PhoneSheet } from "./PhoneSheet";

/**
 * The question kinds in a sheet from the bottom, one row each (64px):
 * "Add a question" picks the kind of a new question, "Change type" the kind
 * of the open one (`current` marks it).
 */
export function QuestionTypeSheet({
  open,
  onOpenChange,
  title,
  types,
  current,
  disabled = false,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Leaves some kinds out (a note's quiz takes choice questions only). */
  types?: readonly QuizQuestionType[];
  current?: QuizQuestionType;
  disabled?: boolean;
  onPick: (type: QuizQuestionType) => void;
}) {
  const shown = CHOICES.filter(
    (choice) => !types || types.includes(choice.type),
  );
  return (
    <PhoneSheet open={open} onOpenChange={onOpenChange} title={title}>
      {shown.map(({ type, line, icon }) => (
        <button
          key={type}
          type="button"
          disabled={disabled}
          aria-current={current === type ? "true" : undefined}
          onClick={() => {
            onOpenChange(false);
            onPick(type);
          }}
          className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"
        >
          <IconTile colour="yellow" icon={icon} size="md" />
          <span className="grid min-w-0 flex-1">
            <span className="text-base font-semibold text-(--text)">
              {QUESTION_TYPE_LABELS[type]}
            </span>
            <span className="text-sm text-(--muted)">{line}</span>
          </span>
          {current === type ? (
            <Check
              size={20}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-(--accent-ink,var(--accent))"
            />
          ) : null}
        </button>
      ))}
    </PhoneSheet>
  );
}
