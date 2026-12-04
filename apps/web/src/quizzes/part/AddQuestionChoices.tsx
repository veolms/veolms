import { useId, type ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { CheckSquareIcon as CheckSquare } from "@phosphor-icons/react/CheckSquare";
import { RadioButtonIcon as RadioButton } from "@phosphor-icons/react/RadioButton";
import { TextTIcon as TextT } from "@phosphor-icons/react/TextT";
import { ToggleLeftIcon as ToggleLeft } from "@phosphor-icons/react/ToggleLeft";
import type { QuizQuestionType } from "@veolms/contracts";

/** Each question type's name, as its pill and its Add question choice read. */
export const QUESTION_TYPE_LABELS: Record<QuizQuestionType, string> = {
  single_choice: "Single choice",
  multiple_choice: "Multiple choice",
  true_false: "True or false",
  short_answer: "Short answer",
};

const CHOICES: readonly {
  type: QuizQuestionType;
  line: string;
  icon: Icon;
}[] = [
  { type: "single_choice", line: "One right answer", icon: RadioButton },
  {
    type: "multiple_choice",
    line: "One or more right answers",
    icon: CheckSquare,
  },
  { type: "true_false", line: "A statement to judge", icon: ToggleLeft },
  { type: "short_answer", line: "Learner types a word", icon: TextT },
];

function Choice({
  type,
  line,
  icon: Glyph,
  disabled,
  onAdd,
}: (typeof CHOICES)[number] & {
  disabled: boolean;
  onAdd: (type: QuizQuestionType) => void;
}) {
  const lineId = useId();
  const label = QUESTION_TYPE_LABELS[type];
  return (
    <button
      type="button"
      aria-label={label}
      aria-describedby={lineId}
      disabled={disabled}
      onClick={() => onAdd(type)}
      className="grid cursor-pointer justify-items-start gap-1 rounded-xl bg-(--card) p-3.5 text-left text-(--text) transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-55"
    >
      <Glyph
        size={18}
        weight="bold"
        aria-hidden="true"
        className="mb-1 text-(--text-secondary)"
      />
      <strong className="text-sm font-bold">{label}</strong>
      <span id={lineId} className="text-[0.78rem] text-(--muted)">
        {line}
      </span>
    </button>
  );
}

/**
 * "Add question": the question types as large choices; one press adds a
 * question of that type and opens it. `types` leaves some out (a note's
 * quiz takes choice questions only).
 */
export function AddQuestionChoices({
  types,
  disabled,
  onAdd,
  children,
}: {
  types?: readonly QuizQuestionType[];
  disabled: boolean;
  onAdd: (type: QuizQuestionType) => void;
  /** More ways to add questions (writing them with AI). */
  children?: ReactNode;
}) {
  const headingId = useId();
  const shown = CHOICES.filter(
    (choice) => !types || types.includes(choice.type),
  );
  return (
    <section aria-labelledby={headingId} className="mt-5.5">
      <h4
        id={headingId}
        className="m-0 mb-2.5 text-[0.94rem] font-bold text-(--text)"
      >
        Add question
      </h4>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2">
        {shown.map((choice) => (
          <Choice
            key={choice.type}
            {...choice}
            disabled={disabled}
            onAdd={onAdd}
          />
        ))}
      </div>
      {children ? <div className="mt-2.5">{children}</div> : null}
    </section>
  );
}
