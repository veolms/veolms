import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { NumberTile } from "../../../components/lesson-editor/NumberTile";
import { QUESTION_TYPE_LABELS } from "../../part/AddQuestionChoices";
import type { SheetQuestion } from "../../part/QuizReadingSheet";

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The plain line under a question's words: what it asks for, or what is missing. */
function lineOf(question: SheetQuestion) {
  if (question.questionType === "short_answer")
    return "Learners write an answer";
  if (question.questionType === "true_false") {
    const right = question.options.find((option) => option.isCorrect);
    return right ? `${right.text} is correct` : "No right answer chosen";
  }
  return count(question.options.length, "option", "options");
}

/**
 * The phone's question list: every question one collapsed row (64px or
 * more), the whole row the tap that opens it full screen.
 */
export function QuestionRows({
  questions,
  canEdit,
  questionKey,
  onEdit,
}: {
  questions: SheetQuestion[];
  canEdit: boolean;
  questionKey: (id: string) => string;
  onEdit: (id: string) => void;
}) {
  return (
    <ol className="m-0 grid list-none grid-cols-1 gap-2.5 p-0">
      {questions.map((question) => (
        <li
          key={questionKey(question.id)}
          data-quiz-question-id={question.id}
          className="le-card scroll-mt-24 rounded-xl bg-(--le-card)"
        >
          <button
            type="button"
            data-quiz-sheet-question=""
            disabled={!canEdit}
            aria-label={question.prompt || "Untitled question"}
            aria-describedby={`quiz-hint-${question.id}`}
            onClick={() => onEdit(question.id)}
            className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:hover:bg-transparent motion-reduce:transition-none"
          >
            <NumberTile n={question.number} size="md" />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold break-words text-(--text)">
                {question.prompt || "Untitled question"}
              </span>
              <span
                id={`quiz-hint-${question.id}`}
                className={`inline-flex items-center gap-1.5 text-sm ${
                  question.problem
                    ? "font-medium text-(--status-changes)"
                    : "text-(--muted)"
                }`}
              >
                {question.problem ? (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-(--status-changes)"
                  />
                ) : null}
                {question.problem
                  ? question.problem.charAt(0).toUpperCase() +
                    question.problem.slice(1)
                  : lineOf(question)}
              </span>
            </span>
            <span className="shrink-0 rounded-md bg-(--surface-strong) px-2 py-1 text-xs font-semibold text-(--le-text-2)">
              {QUESTION_TYPE_LABELS[question.questionType]}
            </span>
            <CaretRight
              size={18}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-(--le-text-3)"
            />
          </button>
        </li>
      ))}
    </ol>
  );
}
