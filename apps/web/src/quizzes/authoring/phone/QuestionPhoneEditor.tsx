import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QUIZ_TEXT_RESPONSE_MAX_LENGTH } from "@veolms/contracts";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { XIcon as X } from "@phosphor-icons/react/X";
import { Button } from "../../../components/Button";
import { FullScreenLayer } from "../../../components/layers/FullScreenLayer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { useBackDismiss } from "../../../navigation/useBackDismiss";
import { CategoryPicker } from "../../QuestionCategory";
import { QuizRichTextField } from "../../QuizRichTextField";
import {
  ANSWER_LIMIT_FIELDS,
  CAUTION_TEXT,
  inputClass,
  NOTE_QUESTION_TYPES,
  type EditableQuestion,
} from "../quizAuthoringModel";
import { QUESTION_TYPE_LABELS } from "../../part/AddQuestionChoices";
import { QuestionAiRewriteBlock } from "../QuestionAiRewriteBlock";
import {
  changePointsInput,
  commitPointsInput,
  useQuestionExplanation,
} from "../questionEditorShared";
import { QuestionSaveStatus } from "../QuestionSaveStatus";
import type { QuizAuthoring } from "../useQuizAuthoring";
import { QuestionTypeSheet } from "./QuestionTypeSheet";

const LABEL = "text-sm font-semibold text-(--text-secondary)";
/** A 44px round button (icons only). */
const ICON_BUTTON =
  "inline-grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-35 motion-reduce:transition-none";
const FIELD = `${inputClass} h-12! w-full min-w-0 rounded-xl! px-3.5! text-base!`;

/** Points range of a question (the API takes more than 0 up to 10,000). */
const MAX_POINTS = 10_000;

/**
 * The open question on a phone: one full-screen editor in one column. A
 * slim top bar (back, "Question N of M", a menu holding Delete), the same
 * fields as the inline editor on the laptop, and a "Done" bar at the
 * bottom. The question is still saved as it is typed.
 */
export function QuestionPhoneEditor({
  authoring,
  question,
  number,
  total,
}: {
  authoring: QuizAuthoring;
  question: EditableQuestion;
  number: number;
  total: number;
}) {
  const titleId = useId();
  const pointsId = useId();
  const [typeSheetOpen, setTypeSheetOpen] = useState(false);
  const explanation = useQuestionExplanation(authoring, question, true);
  const stableQuestionKey = authoring.questionStableKey(question.id);
  // Android's Back button goes back to the questions, as the arrow does.
  useBackDismiss({ open: true, onDismiss: authoring.leaveQuestionEdit });

  // The layer takes the focus when it opens and gives it back to what opened
  // it (the question's row) when it closes.
  const layerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement;
    layerRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  const isChoice = authoring.questionType !== "short_answer";
  const reasonsShown = explanation.explanationOpen;

  const setOptions = (next: typeof authoring.options) => {
    authoring.setOptions(next);
    authoring.scheduleAutoSaveQuestion(undefined, next);
  };
  const changeOption = (
    index: number,
    change: Partial<(typeof authoring.options)[number]>,
  ) =>
    setOptions(
      authoring.options.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...change } : item,
      ),
    );

  const typedPoints = parseFloat(authoring.pointsInput);
  const points =
    Number.isFinite(typedPoints) && typedPoints > 0
      ? typedPoints
      : authoring.points;
  const stepPoints = (step: 1 | -1) => {
    const next = Number((points + step).toFixed(2));
    if (next <= 0 || next > MAX_POINTS) return;
    changePointsInput(authoring, String(next));
    authoring.flushQuestionSave(undefined, undefined, undefined, next);
  };
  const stepButton =
    "inline-grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl bg-(--surface-strong) text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) aria-disabled:cursor-not-allowed aria-disabled:opacity-45 motion-reduce:transition-none";

  return createPortal(
    // Above the Edit lesson page (z-48) and the bottom menu (z-140), under
    // the sheets (z-180) and dialogs it opens. lesson-editor-depth: the
    // page's work and field colours, which this layer (a portal) lacks.
    <FullScreenLayer
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={layerRef}
      tabIndex={-1}
      onKeyDown={(event) => {
        // A menu or sheet that handled Escape has already marked it.
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.stopPropagation();
          authoring.leaveQuestionEdit();
          return;
        }
        // Tab stays inside the layer. A menu or sheet opened from it is
        // portalled, so only keys pressed on the layer's own elements count.
        const layer = layerRef.current;
        if (
          event.key !== "Tab" ||
          !layer ||
          !(event.target instanceof Node) ||
          !layer.contains(event.target)
        ) {
          return;
        }
        const stops = Array.from(
          layer.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.getClientRects().length > 0);
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (!first || !last) return;
        if (
          event.shiftKey &&
          (event.target === first || event.target === layer)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && event.target === last) {
          event.preventDefault();
          first.focus();
        }
      }}
      className="outline-none lesson-editor-depth z-150 bg-(--main-surface) text-(--text)"
    >
      <div className="flex min-h-14 shrink-0 items-center gap-1 border-b border-(--le-card-line) px-2">
        <button
          type="button"
          aria-label="Back to the questions"
          title="Back to the questions"
          onClick={authoring.leaveQuestionEdit}
          className={ICON_BUTTON}
        >
          <CaretLeft size={22} weight="bold" aria-hidden="true" />
        </button>
        <h2
          id={titleId}
          className="m-0 min-w-0 flex-1 truncate px-1 text-lg font-bold"
        >
          Question {number} of {total}
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Question menu"
            title="Question menu"
            className={ICON_BUTTON}
          >
            <DotsThreeVertical size={22} weight="bold" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 min-w-0">
            <DropdownMenuItem
              disabled={authoring.deleteQuestion.isPending}
              onClick={() => authoring.removeQuestion(question)}
              className="text-(--danger)"
            >
              <Trash size={18} aria-hidden="true" /> Delete question
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto overscroll-contain px-4 pt-4 pb-6">
        <QuestionAiRewriteBlock
          authoring={authoring}
          endUndo={explanation.endUndo}
        />

        <div className="flex items-center justify-between gap-3">
          <span className="rounded-lg bg-(--surface-strong) px-3 py-2 text-sm font-semibold text-(--le-text-2)">
            {QUESTION_TYPE_LABELS[authoring.questionType]}
          </span>
          <button
            type="button"
            onClick={() => setTypeSheetOpen(true)}
            className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-(--le-field-line) px-4 text-base font-semibold text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none"
          >
            Change type
          </button>
        </div>

        <div className="grid min-w-0 gap-1.5">
          <span className={LABEL}>Question</span>
          <QuizRichTextField
            label="Question prompt"
            value={authoring.prompt}
            onChange={(val) => {
              authoring.setPrompt(val);
              authoring.scheduleAutoSaveQuestion(undefined, undefined, val);
            }}
            documentId={`quiz-${authoring.quizId}-question-${stableQuestionKey}-${authoring.aiRevision}`}
            placeholder="Write a clear, unambiguous question..."
            touch
          />
        </div>

        <CategoryPicker
          touch
          name={`question-category-${authoring.editingQuestionId ?? "new"}`}
          value={authoring.category}
          onChange={(next) => {
            authoring.setCategory(next);
            authoring.scheduleAutoSaveQuestion(
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              { category: next },
            );
          }}
        />

        <div className="flex items-center justify-between gap-3">
          <label htmlFor={pointsId} className={LABEL}>
            Points
          </label>
          <span className="inline-flex items-center gap-2">
            <button
              type="button"
              aria-label="Points: one less"
              title="One less"
              aria-disabled={points - 1 <= 0 || undefined}
              onClick={() => stepPoints(-1)}
              className={stepButton}
            >
              <Minus size={18} weight="bold" aria-hidden="true" />
            </button>
            <input
              id={pointsId}
              type="text"
              inputMode="decimal"
              value={authoring.pointsInput}
              onChange={(event) =>
                changePointsInput(authoring, event.target.value)
              }
              onBlur={() => commitPointsInput(authoring)}
              placeholder="1"
              className={`${inputClass} h-11! w-18 rounded-xl! px-1! text-center text-base! tabular-nums`}
            />
            <button
              type="button"
              aria-label="Points: one more"
              title="One more"
              aria-disabled={points + 1 > MAX_POINTS || undefined}
              onClick={() => stepPoints(1)}
              className={stepButton}
            >
              <Plus size={18} weight="bold" aria-hidden="true" />
            </button>
          </span>
        </div>

        {isChoice ? (
          <div className="grid gap-2">
            <span className={LABEL}>
              Answers · tap the circle for the right one
            </span>
            {authoring.options.map((option, optIndex) => (
              <div
                key={option.id ?? optIndex}
                className="grid grid-cols-[3rem_minmax(0,1fr)_2.75rem] items-center gap-1.5"
              >
                <label
                  title={`Mark option ${optIndex + 1} as correct`}
                  className="relative grid size-12 cursor-pointer place-items-center"
                >
                  <input
                    type={
                      authoring.questionType === "multiple_choice"
                        ? "checkbox"
                        : "radio"
                    }
                    name={`correct-${authoring.quizId}-${question.id}`}
                    checked={option.isCorrect}
                    onChange={(event) =>
                      authoring.setCorrect(optIndex, event.target.checked)
                    }
                    aria-label={`Mark option ${optIndex + 1} as correct`}
                    className="peer absolute inset-0 size-full cursor-pointer opacity-0"
                  />
                  <span
                    aria-hidden="true"
                    className={`inline-grid size-8 place-items-center peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--accent) ${
                      authoring.questionType === "multiple_choice"
                        ? "rounded-lg"
                        : "rounded-full"
                    } ${
                      option.isCorrect
                        ? "bg-(--status-live) text-(--part-glyph)"
                        : "border-2 border-(--le-field-line-hover) bg-transparent"
                    }`}
                  >
                    {option.isCorrect ? (
                      <Check size={18} weight="bold" />
                    ) : null}
                  </span>
                </label>
                <input
                  value={option.text}
                  onChange={(event) =>
                    changeOption(optIndex, { text: event.target.value })
                  }
                  onBlur={() => authoring.flushQuestionSave()}
                  aria-label={`Option ${optIndex + 1}`}
                  placeholder={`Option ${optIndex + 1}`}
                  className={`${FIELD} ${
                    option.isCorrect
                      ? "border-[color-mix(in_srgb,var(--status-live)_60%,transparent)]!"
                      : ""
                  }`}
                />
                <button
                  type="button"
                  disabled={
                    authoring.options.length <= 2 ||
                    authoring.questionType === "true_false"
                  }
                  onClick={() =>
                    setOptions(
                      authoring.options.filter(
                        (_, itemIndex) => itemIndex !== optIndex,
                      ),
                    )
                  }
                  title={`Remove option ${optIndex + 1}`}
                  aria-label={`Remove option ${optIndex + 1}`}
                  className={`${ICON_BUTTON} hover:text-(--danger)`}
                >
                  <Trash size={20} aria-hidden="true" />
                </button>
              </div>
            ))}
            {authoring.questionType !== "true_false" ? (
              <Button
                variant="helper"
                elevation="flat"
                onClick={() =>
                  setOptions([
                    ...authoring.options,
                    {
                      text: `Option ${authoring.options.length + 1}`,
                      isCorrect: false,
                      feedback: "",
                    },
                  ])
                }
                className="h-12! w-full! gap-2! rounded-xl! text-base!"
              >
                <Plus size={18} weight="bold" aria-hidden="true" />
                Add option
              </Button>
            ) : null}
          </div>
        ) : (
          // A free response: the learner writes anything and there is
          // nothing to match it against. The author sets only how short or
          // long the answer may be.
          <div className="grid gap-2.5">
            <span className={LABEL}>Learners get a text box</span>
            {ANSWER_LIMIT_FIELDS.map(({ field, label: fieldLabel }) => (
              <label key={field} className="grid gap-1.5">
                <span className="text-sm text-(--text-secondary)">
                  {fieldLabel}
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={QUIZ_TEXT_RESPONSE_MAX_LENGTH}
                  step={1}
                  value={authoring.answerLimitsInput[field]}
                  onChange={(event) =>
                    authoring.changeAnswerLimit(field, event.target.value)
                  }
                  onBlur={() =>
                    // An emptied or half-typed field shows the value that is
                    // kept.
                    authoring.setAnswerLimitsInput((current) => ({
                      ...current,
                      [field]: String(authoring.answerLimits[field]),
                    }))
                  }
                  className={FIELD}
                />
              </label>
            ))}
          </div>
        )}

        {reasonsShown ? (
          <section
            aria-label="Explanation"
            className="grid gap-3 rounded-2xl border border-(--le-card-line) bg-(--le-card) p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="m-0 text-base font-bold">Explain the answer</h3>
              <button
                type="button"
                onClick={explanation.removeExplanation}
                className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) motion-reduce:transition-none"
              >
                <X size={16} weight="bold" aria-hidden="true" />
                Remove explanation
              </button>
            </div>
            <QuizRichTextField
              label="Answer explanation"
              value={authoring.explanation}
              onChange={(val) => {
                authoring.setExplanation(val);
                authoring.scheduleAutoSaveQuestion(
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  val,
                );
              }}
              documentId={`quiz-${authoring.quizId}-explanation-${stableQuestionKey}-${authoring.aiRevision}`}
              placeholder="Explain why the correct answer is right..."
              minHeight="min-h-20"
              touch
            />
            {isChoice
              ? authoring.options.map((option, optIndex) => (
                  <label key={option.id ?? optIndex} className="grid gap-1.5">
                    <span className="text-sm text-(--text-secondary)">
                      Why option {optIndex + 1} is wrong / right
                    </span>
                    <input
                      value={option.feedback}
                      maxLength={300}
                      onChange={(event) =>
                        changeOption(optIndex, { feedback: event.target.value })
                      }
                      onBlur={() => authoring.flushQuestionSave()}
                      aria-label={`Why option ${optIndex + 1} is wrong / right`}
                      placeholder="Why this is wrong / right"
                      className={FIELD}
                    />
                  </label>
                ))
              : null}
          </section>
        ) : (
          <button
            type="button"
            onClick={explanation.showExplanationBlock}
            className="flex h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-(--le-field-line) px-4 text-left text-base font-semibold text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none"
          >
            Explain the answer
            <span className="text-sm font-normal text-(--muted)">optional</span>
          </button>
        )}
        {explanation.removedExplanation !== null ? (
          <div
            role="status"
            className="flex items-center gap-3 rounded-xl border border-dashed border-(--le-field-line-hover) px-3.5 py-1.5"
          >
            <span className="flex-1 text-sm text-(--le-text-2)">
              Explanation removed.
            </span>
            <Button
              variant="quiet"
              elevation="flat"
              onClick={explanation.undoRemoveExplanation}
              className="h-11! px-4!"
            >
              Undo
            </Button>
          </div>
        ) : null}

        {/* An unfinished question is not saved. Saying so here beats a save
            indicator that stays silent while nothing is being saved. */}
        <div className="flex min-h-5 items-center justify-center">
          {authoring.editingProblem ? (
            <p
              role="status"
              className={`text-center text-xs font-semibold ${CAUTION_TEXT}`}
            >
              {authoring.quizId ? "Not saved yet" : "Not finished"}:{" "}
              {authoring.editingProblem}.
            </p>
          ) : (
            <QuestionSaveStatus
              status={authoring.questionSaveStatus}
              onRetry={authoring.retryQuestionSave}
            />
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-(--le-card-line) bg-(--main-surface) px-4 py-3">
        <Button
          aria-label="Done editing question"
          onClick={authoring.leaveQuestionEdit}
          elevation="flat"
          className="h-12! w-full! gap-2! rounded-xl! text-base!"
        >
          <Check size={18} weight="bold" aria-hidden="true" />
          Done
        </Button>
      </div>

      <QuestionTypeSheet
        open={typeSheetOpen}
        onOpenChange={setTypeSheetOpen}
        title="Change type"
        types={
          authoring.forNote && authoring.questionType !== "short_answer"
            ? NOTE_QUESTION_TYPES
            : undefined
        }
        current={authoring.questionType}
        onPick={authoring.selectType}
      />
    </FullScreenLayer>,
    document.body,
  );
}
