import { useEffect, useRef, type ReactNode } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import {
  QUIZ_QUESTION_CATEGORY_LABELS,
  type QuizQuestionCategory,
  type QuizQuestionType,
} from "@veolms/contracts";
import { NumberTile } from "../../components/lesson-editor/NumberTile";
import type { QuestionTextPart } from "../authoring/quizAuthoringModel";
import { QUESTION_TYPE_LABELS } from "./AddQuestionChoices";
import { CATEGORY_LOOK, CategoryBars } from "../categoryLook";

export type SheetQuestion = {
  id: string;
  number: number;
  /** The question as plain text. */
  prompt: string;
  /** The same in pieces, so that code is drawn on its own lines. */
  promptParts: QuestionTextPart[];
  questionType: QuizQuestionType;
  points: number;
  options: { id: string; text: string; isCorrect: boolean }[];
  acceptedAnswers: string[];
  category: QuizQuestionCategory | null;
  /** What keeps the question from saving, or null when it is ready. */
  problem: string | null;
};

// A click on one of these leaves the open question open.
// `data-keeps-question-open`: the "Edit quiz" panel's "Close panel" and the
// tab that reopens it (the question is still open when it comes back), and
// the page's Undo and Redo (the value they put back shows in the open question).
const FLOATING_PORTAL_SELECTOR =
  "[data-quiz-sheet-question], [data-quiz-add-question], [data-keeps-question-open], [role='listbox'], [role='menu'], [role='option'], [role='menuitem'], .cm-tooltip";

/**
 * The Quiz part's reading sheet: every question open to read, with its
 * options and right answer in green. Clicking a question opens its editor
 * in place; clicking outside or pressing Done leaves edit mode.
 */
export function QuizReadingSheet({
  questions,
  editingId,
  canEdit,
  shuffled: _shuffled,
  onEdit,
  onLeaveEdit,
  editor,
  questionKey,
}: {
  questions: SheetQuestion[];
  editingId: string | null;
  canEdit: boolean;
  shuffled: boolean;
  onEdit: (id: string) => void;
  onLeaveEdit: () => void;
  editor: ReactNode;
  questionKey?: (id: string) => string;
}) {
  void _shuffled;
  const editingItemRef = useRef<HTMLLIElement | null>(null);
  const startedOutsideRef = useRef(false);
  const onLeaveEditRef = useRef(onLeaveEdit);
  onLeaveEditRef.current = onLeaveEdit;

  const hasEditing = editingId !== null;
  useEffect(() => {
    if (!hasEditing) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      startedOutsideRef.current =
        target instanceof Element &&
        !(editingItemRef.current?.contains(target) ?? false);
    };
    const onDocumentClick = (event: MouseEvent) => {
      if (!startedOutsideRef.current) return;
      startedOutsideRef.current = false;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (editingItemRef.current?.contains(target)) return;
      if (target.closest(FLOATING_PORTAL_SELECTOR)) return;
      // The "Edit quiz" panel is tucked away (NoteBuilderPanel.tsx): the
      // author's place in it is kept while they use the note.
      if (editingItemRef.current?.closest("[data-quiz-tucked]")) return;
      onLeaveEditRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onDocumentClick);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onDocumentClick);
    };
  }, [hasEditing]);

  if (!questions.length) return null;

  return (
    <ol className="m-0 grid list-none grid-cols-1 gap-2.5 p-0">
      {questions.map((question) => {
        const isEditing = question.id === editingId;
        const pointsLabel = `${question.points} ${question.points === 1 ? "pt" : "pts"}`;
        const typeLabel = QUESTION_TYPE_LABELS[question.questionType];
        const key = questionKey ? questionKey(question.id) : question.id;

        if (isEditing) {
          return (
            <li
              key={key}
              ref={editingItemRef}
              data-quiz-question-id={question.id}
              className="le-card scroll-mt-24 rounded-xl bg-(--le-card) ring-[1.5px] ring-inset ring-(--accent)"
            >
              <div className="flex items-center justify-between gap-2 px-4 pt-3.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex rounded-[7px]"
                    style={{
                      boxShadow:
                        "0 0 12px color-mix(in srgb, var(--button-primary) 45%, transparent)",
                    }}
                  >
                    <NumberTile n={question.number} selected size="sm" />
                  </span>
                  <span className="text-xs font-semibold text-(--le-text-3)">
                    Editing question {question.number}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-xs text-(--le-text-4)">
                  <span className="rounded-md bg-(--surface-strong) px-1.75 py-0.5 text-[0.71875rem] font-semibold text-(--le-text-2)">
                    {typeLabel}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">
                    {pointsLabel}
                  </span>
                </div>
              </div>
              {editor}
            </li>
          );
        }

        const title = question.prompt || "Untitled question";

        return (
          <li
            key={key}
            data-quiz-question-id={question.id}
            className="le-card scroll-mt-24 rounded-xl bg-(--le-card)"
          >
            <button
              type="button"
              data-quiz-sheet-question=""
              disabled={!canEdit}
              aria-label={title}
              aria-describedby={`quiz-hint-${question.id}`}
              onClick={() => onEdit(question.id)}
              className="block w-full cursor-pointer rounded-xl px-4 py-3.5 text-left transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:hover:bg-transparent"
            >
              <div className="flex items-start gap-2.5">
                <NumberTile n={question.number} size="sm" />
                <span className="min-w-0 flex-1 pt-0.5 text-[0.90625rem] leading-snug font-semibold text-(--text)">
                  {question.promptParts.length
                    ? question.promptParts.map((part, at) =>
                        part.code ? (
                          <code
                            key={at}
                            className="my-1.5 block font-mono text-[0.8125rem] font-normal wrap-break-word whitespace-pre-wrap"
                          >
                            {part.text}
                          </code>
                        ) : (
                          <span key={at} className="block">
                            {part.text}
                          </span>
                        ),
                      )
                    : title}
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-2 pt-0.5 text-xs text-(--le-text-4)">
                  <span className="rounded-md bg-(--surface-strong) px-1.75 py-0.5 text-[0.71875rem] font-semibold text-(--le-text-2)">
                    {typeLabel}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">
                    {pointsLabel}
                  </span>
                </span>
              </div>

              <div
                id={`quiz-hint-${question.id}`}
                className="mt-2 ml-8.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs"
              >
                {question.category ? (
                  <span
                    className="inline-flex items-center gap-1.5 font-semibold"
                    style={{ color: CATEGORY_LOOK[question.category].text }}
                  >
                    <CategoryBars category={question.category} />
                    {QUIZ_QUESTION_CATEGORY_LABELS[question.category]}
                  </span>
                ) : null}
                {question.problem ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-(--status-changes)">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-(--status-changes)"
                    />
                    {question.problem.charAt(0).toUpperCase() +
                      question.problem.slice(1)}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-(--status-live)">
                    <Check size={12} weight="bold" aria-hidden="true" />
                    <span className="sr-only">Ready</span>
                  </span>
                )}
              </div>

              {question.questionType === "short_answer" ? (
                question.acceptedAnswers.length > 0 ? (
                  <ul className="m-0 mt-2.5 ml-8.5 flex list-none flex-wrap gap-1.5 p-0">
                    {question.acceptedAnswers.map((answer, index) => (
                      <li
                        key={`${answer}-${index}`}
                        className="rounded-md bg-(--track) px-2.5 py-1 text-xs font-medium text-(--le-text-2)"
                      >
                        {answer}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="m-0 mt-2 ml-8.5 text-xs text-(--le-text-4)">
                    Learners write a text response.
                  </p>
                )
              ) : (
                <>
                  <ul className="m-0 mt-2.5 ml-8.5 grid list-none gap-1.5 p-0">
                    {question.options.map((option) => (
                      <li
                        key={option.id}
                        className={`flex items-center gap-2.25 rounded-lg px-2.5 py-1.75 text-[0.8125rem] ${
                          option.isCorrect
                            ? "bg-[color-mix(in_srgb,var(--status-live)_10%,transparent)] text-(--text) ring-1 ring-inset ring-[color-mix(in_srgb,var(--status-live)_35%,transparent)]"
                            : "bg-(--track) text-(--le-text-2)"
                        }`}
                      >
                        {option.isCorrect ? (
                          <span
                            aria-hidden="true"
                            className="inline-grid h-4 w-4 shrink-0 place-items-center rounded-full bg-(--status-live) text-(--part-glyph)"
                          >
                            <Check size={10} weight="bold" />
                          </span>
                        ) : (
                          <span
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 rounded-full border-[1.5px] border-(--le-field-line-hover)"
                          />
                        )}
                        <span className="min-w-0 flex-1 break-words">
                          {option.text}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
