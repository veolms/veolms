import { useId, type ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { CheckSquareIcon as CheckSquare } from "@phosphor-icons/react/CheckSquare";
import { RadioButtonIcon as RadioButton } from "@phosphor-icons/react/RadioButton";
import { TextTIcon as TextT } from "@phosphor-icons/react/TextT";
import { ToggleLeftIcon as ToggleLeft } from "@phosphor-icons/react/ToggleLeft";
import type { QuizQuestionType } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";

/** Each question type's name, as its chip and its Add question button read. */
export const QUESTION_TYPE_LABELS: Record<QuizQuestionType, string> = {
  single_choice: "Single choice",
  multiple_choice: "Multiple choice",
  true_false: "True or false",
  short_answer: "Short answer",
};

/** Each kind with its icon and the line that says what it is. */
export const CHOICES: readonly {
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

/**
 * One "Add a question" row at the bottom of the sheet with the kinds as
 * helper buttons; one press adds a question of that type and opens it.
 * `types` leaves some out (a note's quiz takes choice questions only).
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
    <section
      aria-labelledby={headingId}
      data-quiz-add-question=""
      className={`mt-4 border-t pt-4 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4
          id={headingId}
          className="m-0 mr-1 text-[0.8125rem] font-semibold text-(--le-text-3)"
        >
          Add a question
        </h4>
        {shown.map(({ type, line, icon: Glyph }) => (
          <Button
            key={type}
            variant="helper"
            elevation="flat"
            disabled={disabled}
            title={line}
            onClick={() => onAdd(type)}
            className="h-8.5! gap-1.5! px-3! text-[0.8125rem]!"
          >
            <Glyph size={15} weight="bold" aria-hidden="true" />
            {QUESTION_TYPE_LABELS[type]}
          </Button>
        ))}
      </div>
      {children ? <div className="mt-2.5">{children}</div> : null}
    </section>
  );
}
