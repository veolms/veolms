import { useId, type ReactNode } from "react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import type { QuizQuestionType } from "@veolms/contracts";
import { SolidPill } from "../../components/lesson-editor/chips";
import { LESSON_EDITOR_ICON_BUTTON } from "../../components/lesson-editor/partIdentity";
import { QUESTION_TYPE_LABELS } from "./AddQuestionChoices";

export interface QuizQuestionRow {
  id: string;
  /** The prompt as one line of plain text. */
  summary: string;
  questionType: QuizQuestionType;
  points: number;
}

/**
 * The quiz's questions, numbered, one row each: the prompt, the type, the
 * points. Pressing a row opens the question's editor inside it; one is open
 * at a time.
 */
export function QuizQuestionRows({
  questions,
  openId,
  canEdit,
  onToggle,
  editor,
}: {
  questions: readonly QuizQuestionRow[];
  openId: string | null;
  canEdit: boolean;
  onToggle: (questionId: string) => void;
  /** The editor of the open question. */
  editor: ReactNode;
}) {
  const baseId = useId();
  return (
    <ol className="m-0 grid list-none gap-2 p-0">
      {questions.map((question, index) => {
        const open = question.id === openId;
        const editorId = `${baseId}-${index}`;
        const number = index + 1;
        return (
          <li key={question.id} className="rounded-xl bg-(--card)">
            <div className="flex min-h-14 items-center gap-3 py-2 pr-2 pl-3">
              <span
                aria-hidden="true"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-(--surface-strong) text-[0.8125rem] font-bold text-(--text-secondary)"
              >
                {number}
              </span>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? editorId : undefined}
                disabled={!canEdit}
                onClick={() => onToggle(question.id)}
                className="min-w-0 flex-1 cursor-pointer truncate rounded-md bg-transparent py-1 text-left text-[0.94rem] font-semibold text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default"
              >
                {question.summary || "Untitled question"}
              </button>
              <SolidPill tone="kind">
                {QUESTION_TYPE_LABELS[question.questionType]}
              </SolidPill>
              <span className="min-w-9 shrink-0 text-[0.8125rem] whitespace-nowrap text-(--muted)">
                {question.points} {question.points === 1 ? "pt" : "pts"}
              </span>
              {canEdit ? (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={open ? editorId : undefined}
                  aria-label={
                    open ? `Fold question ${number}` : `Open question ${number}`
                  }
                  title={open ? "Fold" : "Open"}
                  onClick={() => onToggle(question.id)}
                  className={LESSON_EDITOR_ICON_BUTTON}
                >
                  <CaretDown
                    size={16}
                    weight="bold"
                    aria-hidden="true"
                    className={`transition-transform duration-240 ease-(--lesson-editor-ease) motion-reduce:transition-none ${
                      open ? "rotate-180" : ""
                    }`}
                  />
                </button>
              ) : null}
            </div>
            {open ? <div id={editorId}>{editor}</div> : null}
          </li>
        );
      })}
    </ol>
  );
}
