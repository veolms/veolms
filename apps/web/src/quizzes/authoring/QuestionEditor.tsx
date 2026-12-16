import { useEffect, useState } from "react";
import { QUIZ_TEXT_RESPONSE_MAX_LENGTH } from "@veolms/contracts";
import { Check } from "@phosphor-icons/react/Check";
import { FileText } from "@phosphor-icons/react/FileText";
import { LightbulbIcon } from "@phosphor-icons/react/Lightbulb";
import { ListChecksIcon } from "@phosphor-icons/react/ListChecks";
import { Plus } from "@phosphor-icons/react/Plus";
import { Trash } from "@phosphor-icons/react/Trash";
import { X } from "@phosphor-icons/react/X";
import { Button } from "../../components/Button";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { QuizRichTextField } from "../QuizRichTextField";
import { CategoryPicker } from "../QuestionCategory";
import { QuizQuestionAiRewrite } from "../ai/QuizAiTools";
import {
  type EditableQuestion,
  CAUTION_TEXT,
  inputClass,
  QUESTION_TYPES,
  ANSWER_LIMIT_FIELDS,
} from "./quizAuthoringModel";
import { AutoSaveIndicator } from "./AutoSaveIndicator";
import { QuestionSaveStatus } from "./QuestionSaveStatus";
import { type QuizAuthoring } from "./useQuizAuthoring";

/** The open question's editor, inside its row. */
export function QuestionEditor({
  authoring,
  question,
  embedded: partLook,
}: {
  authoring: QuizAuthoring;
  question: EditableQuestion;
  embedded: boolean;
}) {
  const [showExplanation, setShowExplanation] = useState(
    () => !partLook || Boolean(authoring.explanation.trim()),
  );
  const explanationOpen =
    showExplanation || Boolean(authoring.explanation.trim());
  // The text of an explanation just removed, kept for "Undo". It lasts 8
  // seconds, or until this question is closed (its save), whichever is
  // first: the editor unmounts then.
  const [removedExplanation, setRemovedExplanation] = useState<string | null>(
    null,
  );
  // Another question opened in this same editor: the Undo of the last one
  // ends, and the explanation block follows the new question. Adjusted while
  // rendering (not by a key at the call sites, which would remount the editor
  // and drop its focus and scroll). The 8 s timer below stops with the state.
  const [shownQuestionId, setShownQuestionId] = useState(question.id);
  if (shownQuestionId !== question.id) {
    setShownQuestionId(question.id);
    setRemovedExplanation(null);
    // The new question's own explanation: the authoring state may still
    // hold the last question's text in this render.
    setShowExplanation(!partLook || Boolean(question.explanation?.trim()));
  }
  useEffect(() => {
    if (removedExplanation === null) return;
    const timer = window.setTimeout(() => setRemovedExplanation(null), 8000);
    return () => window.clearTimeout(timer);
  }, [removedExplanation]);
  const stableQuestionKey = authoring.questionStableKey(question.id);

  const removeExplanation = () => {
    const text = authoring.explanation;
    authoring.setExplanation("");
    setShowExplanation(false);
    // An explanation that was empty just closes, with no message.
    setRemovedExplanation(text.trim() ? text : null);
    authoring.scheduleAutoSaveQuestion(
      undefined,
      undefined,
      undefined,
      undefined,
      "",
    );
  };
  const undoRemoveExplanation = () => {
    if (removedExplanation === null) return;
    authoring.setExplanation(removedExplanation);
    authoring.scheduleAutoSaveQuestion(
      undefined,
      undefined,
      undefined,
      undefined,
      removedExplanation,
    );
    setShowExplanation(true);
    setRemovedExplanation(null);
  };

  return (
    <div
      className={
        partLook
          ? "space-y-4 px-4 pt-3 pb-4"
          : "border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] p-3 sm:p-5 space-y-3.5 sm:space-y-4"
      }
    >
      {authoring.aiAvailable &&
      authoring.editsQuestions &&
      authoring.effectiveCourseId &&
      authoring.effectiveLessonId ? (
        <QuizQuestionAiRewrite
          courseId={authoring.effectiveCourseId}
          lessonId={authoring.effectiveLessonId}
          question={{
            questionType: authoring.questionType,
            prompt: authoring.prompt,
            points: authoring.points,
            explanation: authoring.explanation || null,
            options: authoring.options.map((option, position) => ({
              text: option.text,
              isCorrect: option.isCorrect,
              position,
            })),
          }}
          onResult={(next) => {
            const nextOptions = next.options.map((option) => ({
              text: option.text,
              isCorrect: option.isCorrect,
              feedback: "",
            }));
            const nextCategory = next.category ?? null;
            authoring.setQuestionType(next.questionType);
            authoring.setPrompt(next.prompt);
            authoring.setExplanation(next.explanation ?? "");
            // A new explanation from the rewrite ends the Undo.
            setRemovedExplanation(null);
            authoring.setOptions(nextOptions);
            authoring.setCategory(nextCategory);
            authoring.setAiRevision((value) => value + 1);
            authoring.scheduleAutoSaveQuestion(
              next.questionType,
              nextOptions,
              next.prompt,
              undefined,
              next.explanation ?? "",
              { category: nextCategory },
            );
          }}
        />
      ) : null}
      {/* Question prompt */}
      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Question prompt <span className="text-(--accent)">*</span>
        </span>
        <QuizRichTextField
          label="Question prompt"
          value={authoring.prompt}
          onChange={(val) => {
            authoring.setPrompt(val);
            authoring.scheduleAutoSaveQuestion(undefined, undefined, val);
          }}
          documentId={`quiz-${authoring.quizId}-question-${stableQuestionKey}-${authoring.aiRevision}`}
          placeholder="Write a clear, unambiguous question..."
        />
      </div>

      {/* Question Type Visual Cards (Course Curriculum Style) */}
      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Question type
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {(authoring.forNote && authoring.questionType !== "short_answer"
            ? QUESTION_TYPES.filter((qt) => qt.type !== "short_answer")
            : QUESTION_TYPES
          ).map((qt) => {
            const isSelected = authoring.questionType === qt.type;
            const IconComp = qt.icon;
            return (
              <div
                key={qt.type}
                className={`relative flex items-center gap-2.5 border rounded-[10px] px-3 py-2.5 text-left transition-[border-color,background-color] duration-150 ease-out cursor-pointer ${
                  isSelected
                    ? "is-selected border-(--accent) bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))]"
                    : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                }`}
                onClick={() => authoring.selectType(qt.type)}
              >
                <div
                  className={`flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
                    isSelected ? "border-(--accent)" : "border-(--muted)"
                  }`}
                >
                  {isSelected && (
                    <div className="size-1.5 rounded-full bg-(--accent)" />
                  )}
                </div>
                <div className="flex items-center justify-center text-(--accent) shrink-0">
                  <IconComp
                    size={16}
                    weight={isSelected ? "fill" : "regular"}
                  />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-(--text) text-[0.82rem] font-bold leading-tight truncate">
                    {qt.label}
                  </span>
                  <span className="text-(--muted) text-[0.70rem] truncate">
                    {qt.description}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Question details: the category and the points */}
      <section
        aria-label="Question details"
        className="space-y-4 rounded-2xl border border-(--le-card-line) bg-(--le-card) p-4 sm:p-5"
      >
        <div className="flex items-center gap-3">
          <IconTile colour="violet" icon={ListChecksIcon} size="md" />
          <h3 className="m-0 text-[0.9375rem] font-bold text-(--text)">
            Question details
          </h3>
        </div>
        <div className="flex flex-col items-start gap-4 min-[640px]:flex-row min-[640px]:flex-wrap min-[640px]:items-end min-[640px]:gap-5">
          <CategoryPicker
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
          <div className="w-full min-[640px]:w-44">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary)">
                Points <span className="text-(--accent)">*</span>
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={authoring.pointsInput}
                onChange={(event) => {
                  let raw = event.target.value;
                  if (raw !== "" && !/^\d*\.?\d*$/.test(raw)) {
                    return;
                  }
                  if (
                    raw.length > 1 &&
                    raw.startsWith("0") &&
                    !raw.startsWith("0.")
                  ) {
                    raw = raw.replace(/^0+/, "") || "0";
                  }
                  authoring.setPointsInput(raw);
                  const parsed = parseFloat(raw);
                  if (!Number.isNaN(parsed) && parsed > 0) {
                    authoring.setPoints(parsed);
                    authoring.scheduleAutoSaveQuestion(
                      undefined,
                      undefined,
                      undefined,
                      parsed,
                    );
                  }
                }}
                onBlur={() => {
                  const parsed = parseFloat(authoring.pointsInput);
                  if (Number.isNaN(parsed) || parsed <= 0) {
                    const fallback =
                      authoring.points > 0 ? authoring.points : 1;
                    authoring.setPoints(fallback);
                    authoring.setPointsInput(String(fallback));
                    authoring.flushQuestionSave(
                      undefined,
                      undefined,
                      undefined,
                      fallback,
                    );
                  } else {
                    authoring.setPoints(parsed);
                    authoring.setPointsInput(String(parsed));
                    authoring.flushQuestionSave(
                      undefined,
                      undefined,
                      undefined,
                      parsed,
                    );
                  }
                }}
                placeholder="1"
                className={`${inputClass} w-full !h-9.5 sm:!h-10`}
              />
            </label>
          </div>
        </div>
      </section>

      {/* Explanation */}
      {explanationOpen ? (
        <section
          aria-label="Explanation"
          className="space-y-3 rounded-2xl border border-(--le-card-line) bg-(--le-card) p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center gap-3">
            <IconTile colour="amber" icon={LightbulbIcon} size="md" />
            <h3 className="m-0 text-[0.9375rem] font-bold text-(--text)">
              Explanation
            </h3>
            <span className="text-xs text-(--le-text-4)">
              shown after the answer
            </span>
            <Button
              variant="quiet"
              elevation="flat"
              onClick={removeExplanation}
              className="ml-auto h-8.5! gap-1.5! px-3! text-xs!"
            >
              <X size={14} weight="bold" aria-hidden="true" />
              Remove explanation
            </Button>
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
          />
        </section>
      ) : null}
      {removedExplanation !== null ? (
        <div
          role="status"
          className="flex items-center gap-3 rounded-xl border border-dashed border-(--le-field-line-hover) px-3.5 py-2.5"
        >
          <span className="text-sm text-(--le-text-2)">
            Explanation removed.
          </span>
          <Button
            variant="quiet"
            elevation="flat"
            onClick={undoRemoveExplanation}
            className="h-8.5! px-3! text-xs!"
          >
            Undo
          </Button>
        </div>
      ) : null}

      {/* Short Answer (Input Box Question) vs Multiple Choice Options */}
      {authoring.questionType === "short_answer" ? (
        // A free response: the learner writes anything and
        // there is nothing to match it against. The author
        // sets only how short or long the answer may be.
        <div className="flex items-start gap-3 rounded-[10px] sm:rounded-[12px] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] p-3 sm:p-4 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] shadow-[inset_0_1px_3px_color-mix(in_srgb,black_10%,transparent)]">
          <FileText
            size={18}
            weight="duotone"
            className="mt-0.5 shrink-0 text-(--accent)"
          />
          <div className="min-w-0 flex-1">
            <span className="text-xs font-bold text-(--text) tracking-tight">
              Learners get a text box
            </span>
            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:max-w-md">
              {ANSWER_LIMIT_FIELDS.map(({ field, label: fieldLabel }) => (
                <label key={field} className="block">
                  <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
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
                      // An emptied or half-typed field
                      // shows the value that is kept.
                      authoring.setAnswerLimitsInput((current) => ({
                        ...current,
                        [field]: String(authoring.answerLimits[field]),
                      }))
                    }
                    className={`${inputClass} w-full !h-9.5 sm:!h-10`}
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* Options & Answer Key Inset Container for Choice Questions */
        <div className="rounded-[10px] sm:rounded-[12px] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] p-2.5 sm:p-4 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] shadow-[inset_0_1px_3px_color-mix(in_srgb,black_10%,transparent)]">
          <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
            <div>
              <span className="text-xs font-bold text-(--text) tracking-tight">
                Options & Answer Key
              </span>
            </div>
            {authoring.questionType !== "true_false" && (
              <button
                type="button"
                onClick={() => {
                  const nextOptions = [
                    ...authoring.options,
                    {
                      text: `Option ${authoring.options.length + 1}`,
                      isCorrect: false,
                      feedback: "",
                    },
                  ];
                  authoring.setOptions(nextOptions);
                  authoring.scheduleAutoSaveQuestion(undefined, nextOptions);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-(--accent) hover:underline cursor-pointer"
              >
                <Plus size={13} weight="bold" />
                <span>Add option</span>
              </button>
            )}
          </div>

          <div className="space-y-2 sm:space-y-2.5">
            {authoring.options.map((option, optIndex) =>
              partLook ? (
                <div
                  key={option.id ?? optIndex}
                  className={`flex min-w-0 items-stretch overflow-hidden rounded-lg border transition-colors motion-reduce:transition-none ${
                    option.isCorrect
                      ? "border-[color-mix(in_srgb,var(--status-live)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-live)_10%,transparent)] shadow-[0_0_14px_color-mix(in_srgb,var(--status-live)_25%,transparent)]"
                      : "border-(--le-field-line) bg-(--track)"
                  }`}
                >
                  <label
                    title={`Mark option ${optIndex + 1} as correct`}
                    className={`relative flex w-10 shrink-0 cursor-pointer items-center justify-center self-stretch border-r transition-colors motion-reduce:transition-none hover:bg-(--hover) ${
                      option.isCorrect
                        ? "border-[color-mix(in_srgb,var(--status-live)_35%,transparent)]"
                        : "border-(--le-field-line)"
                    }`}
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
                      className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                    <span
                      aria-hidden="true"
                      className={`inline-grid h-4.5 w-4.5 place-items-center peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--accent) ${
                        authoring.questionType === "multiple_choice"
                          ? "rounded-[5px]"
                          : "rounded-full"
                      } ${
                        option.isCorrect
                          ? "bg-(--status-live) text-(--part-glyph)"
                          : "border-[1.5px] border-(--le-field-line-hover) bg-transparent"
                      }`}
                    >
                      {option.isCorrect ? (
                        <Check size={11} weight="bold" />
                      ) : null}
                    </span>
                  </label>
                  <div className="flex min-w-0 flex-1 flex-col gap-1 px-2.5 py-2">
                    <input
                      value={option.text}
                      onChange={(event) => {
                        const nextOpts = authoring.options.map(
                          (item, itemIndex) =>
                            itemIndex === optIndex
                              ? {
                                  ...item,
                                  text: event.target.value,
                                }
                              : item,
                        );
                        authoring.setOptions(nextOpts);
                        authoring.scheduleAutoSaveQuestion(undefined, nextOpts);
                      }}
                      onBlur={() => authoring.flushQuestionSave()}
                      className="w-full min-w-0 rounded-md bg-transparent px-1.5 py-0.5 text-sm font-medium text-(--text) outline-none placeholder:text-(--muted) focus:bg-(--track) focus:ring-1 focus:ring-(--accent)"
                      aria-label={`Option ${optIndex + 1}`}
                      placeholder={`Option ${optIndex + 1}`}
                    />
                    <input
                      value={option.feedback}
                      maxLength={300}
                      onChange={(event) => {
                        const nextOpts = authoring.options.map(
                          (item, itemIndex) =>
                            itemIndex === optIndex
                              ? {
                                  ...item,
                                  feedback: event.target.value,
                                }
                              : item,
                        );
                        authoring.setOptions(nextOpts);
                        authoring.scheduleAutoSaveQuestion(undefined, nextOpts);
                      }}
                      onBlur={() => authoring.flushQuestionSave()}
                      className="w-full min-w-0 rounded-md bg-transparent px-1.5 py-0.5 text-xs text-(--le-text-3) outline-none placeholder:text-(--le-text-4) focus:bg-(--track) focus:ring-1 focus:ring-(--accent)"
                      aria-label={`Why option ${optIndex + 1} is wrong / right`}
                      placeholder="Why this is wrong / right"
                    />
                  </div>
                  <div className="flex shrink-0 items-center pr-1.5">
                    <button
                      type="button"
                      disabled={
                        authoring.options.length <= 2 ||
                        authoring.questionType === "true_false"
                      }
                      onClick={() => {
                        const nextOpts = authoring.options.filter(
                          (_, itemIndex) => itemIndex !== optIndex,
                        );
                        authoring.setOptions(nextOpts);
                        authoring.scheduleAutoSaveQuestion(undefined, nextOpts);
                      }}
                      title={`Remove option ${optIndex + 1}`}
                      aria-label={`Remove option ${optIndex + 1}`}
                      className="flex h-8.5 w-8.5 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--danger) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Trash size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  key={option.id ?? optIndex}
                  className="flex items-center gap-1.5 sm:gap-2.5 min-w-0"
                >
                  <label className="flex items-center cursor-pointer p-0.5 sm:p-1">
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
                      className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
                    />
                  </label>
                  <div className="flex flex-1 min-w-0 flex-col gap-1">
                    <input
                      value={option.text}
                      onChange={(event) => {
                        const nextOpts = authoring.options.map(
                          (item, itemIndex) =>
                            itemIndex === optIndex
                              ? {
                                  ...item,
                                  text: event.target.value,
                                }
                              : item,
                        );
                        authoring.setOptions(nextOpts);
                        authoring.scheduleAutoSaveQuestion(undefined, nextOpts);
                      }}
                      onBlur={() => authoring.flushQuestionSave()}
                      className={`${inputClass} w-full min-w-0 !h-9 sm:!h-10`}
                      aria-label={`Option ${optIndex + 1}`}
                      placeholder={`Option ${optIndex + 1}`}
                    />
                    <input
                      value={option.feedback}
                      maxLength={300}
                      onChange={(event) => {
                        const nextOpts = authoring.options.map(
                          (item, itemIndex) =>
                            itemIndex === optIndex
                              ? {
                                  ...item,
                                  feedback: event.target.value,
                                }
                              : item,
                        );
                        authoring.setOptions(nextOpts);
                        authoring.scheduleAutoSaveQuestion(undefined, nextOpts);
                      }}
                      onBlur={() => authoring.flushQuestionSave()}
                      className={`${inputClass} w-full min-w-0 !h-8 text-xs`}
                      aria-label={`Why option ${optIndex + 1} is wrong / right`}
                      placeholder="Why this is wrong / right"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={
                      authoring.options.length <= 2 ||
                      authoring.questionType === "true_false"
                    }
                    onClick={() => {
                      const nextOpts = authoring.options.filter(
                        (_, itemIndex) => itemIndex !== optIndex,
                      );
                      authoring.setOptions(nextOpts);
                      authoring.scheduleAutoSaveQuestion(undefined, nextOpts);
                    }}
                    title={`Remove option ${optIndex + 1}`}
                    aria-label={`Remove option ${optIndex + 1}`}
                    className="flex size-8 sm:size-9 shrink-0 items-center justify-center rounded-lg text-(--muted) hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Trash size={15} />
                  </button>
                </div>
              ),
            )}
          </div>
        </div>
      )}

      {/* Footer / Done editing / Auto-save indicator */}
      {partLook ? (
        <div className="grid grid-cols-[auto_1fr] gap-y-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-3">
          <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
            {!explanationOpen ? (
              <Button
                variant="quiet"
                elevation="flat"
                onClick={() => {
                  setRemovedExplanation(null);
                  setShowExplanation(true);
                }}
                className="relative max-sm:h-10! max-sm:justify-self-start max-sm:px-0! before:absolute before:-inset-y-0.5 before:inset-x-0 before:content-[''] sm:before:hidden h-8.5! gap-1.5! bg-transparent! px-3! text-xs! hover:bg-(--hover)!"
              >
                <Plus size={14} weight="bold" aria-hidden="true" />
                Add explanation
              </Button>
            ) : null}
            <div className="col-start-2 flex min-h-10 items-center justify-end sm:contents">
              {authoring.editingProblem ? (
                <p
                  role="status"
                  className={`text-xs font-semibold max-sm:text-right ${CAUTION_TEXT}`}
                >
                  {authoring.quizId ? "Not saved yet" : "Not finished"}:{" "}
                  {authoring.editingProblem}.
                </p>
              ) : (
                <QuestionSaveStatus
                  status={authoring.questionSaveStatus}
                  onRetry={() => authoring.flushQuestionSave()}
                />
              )}
            </div>
          </div>
          <div className="contents sm:flex sm:items-center sm:gap-2">
            <Button
              variant="danger"
              elevation="flat"
              disabled={authoring.deleteQuestion.isPending}
              onClick={() => authoring.removeQuestion(question)}
              className="relative max-sm:h-10! max-sm:justify-self-start max-sm:px-0! before:absolute before:-inset-y-0.5 before:inset-x-0 before:content-[''] sm:before:hidden h-8.5! gap-1.5! bg-transparent! px-3! text-xs! hover:bg-rose-500/12!"
            >
              <Trash size={14} weight="bold" aria-hidden="true" />
              Delete
            </Button>
            <Button
              variant="helper"
              elevation="flat"
              aria-label="Done editing question"
              title="Finish editing and collapse this question"
              onClick={authoring.leaveQuestionEdit}
              className="relative max-sm:h-10! max-sm:justify-self-end before:absolute before:-inset-y-0.5 before:inset-x-0 before:content-[''] sm:before:hidden h-8.5! gap-1.5! px-3.5! text-xs!"
            >
              <Check size={14} weight="bold" aria-hidden="true" />
              Done
            </Button>
          </div>
        </div>
      ) : (
        <div className="pt-2 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                authoring.flushQuestionSave();
                authoring.setEditingQuestionId(null);
              }}
              className="inline-flex items-center gap-1.5 h-8 sm:h-8.5 px-3 sm:px-3.5 rounded-lg border border-[color-mix(in_srgb,var(--accent)_32%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))] text-xs font-semibold text-(--accent) hover:bg-[color-mix(in_srgb,var(--accent)_16%,var(--surface))] hover:border-(--accent) transition-all duration-150 cursor-pointer"
              title="Finish editing and collapse this question"
              aria-label="Done editing question"
            >
              <Check size={14} weight="bold" />
              <span>Done Editing</span>
            </button>
            {!explanationOpen ? (
              <Button
                variant="quiet"
                elevation="flat"
                onClick={() => {
                  setRemovedExplanation(null);
                  setShowExplanation(true);
                }}
                className="h-8.5! px-3! text-xs!"
              >
                Add explanation
              </Button>
            ) : null}
          </div>
          {/* An unfinished question is not saved. Saying
                                so here beats a save indicator that stays
                                silent while nothing is being saved. */}
          {authoring.editingProblem ? (
            <p
              role="status"
              className={`text-xs font-semibold ${CAUTION_TEXT}`}
            >
              {authoring.quizId ? "Not saved yet" : "Not finished"}:{" "}
              {authoring.editingProblem}.
            </p>
          ) : (
            <AutoSaveIndicator status={authoring.questionSaveStatus} />
          )}
        </div>
      )}
    </div>
  );
}
