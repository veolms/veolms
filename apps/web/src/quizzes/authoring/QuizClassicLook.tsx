import { useState } from "react";
import { Button } from "../../components/Button";
import { CenteredLoadingSpinner } from "../../components/LoadingSpinner";
import { BookOpen } from "@phosphor-icons/react/BookOpen";
import { CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { DotsSixVertical } from "@phosphor-icons/react/DotsSixVertical";
import { FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { Info } from "@phosphor-icons/react/Info";
import { Plus } from "@phosphor-icons/react/Plus";
import { Trash } from "@phosphor-icons/react/Trash";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { ThemedSelect } from "../../ThemedSelect";
import { SettingsToggle } from "../../settings/SettingsControls";
import { QuizRichTextField } from "../QuizRichTextField";
import { markdownToPlainText } from "../../learning/discussion-editor/types";
import { QuizAuthoringLoadingSkeleton } from "../QuizAuthoringLoadingSkeleton";
import { ElevatedCard } from "../../components/ElevatedCard";
import { QuizAiWriter } from "../ai/QuizAiTools";
import {
  UNPUBLISHED_CHANGES_NOTICE,
  CAUTION_TEXT,
  inputClass,
  textareaClass,
  getQuestionTypeMeta,
  stripHtml,
} from "./quizAuthoringModel";
import { AutoSaveIndicator } from "./AutoSaveIndicator";
import { type QuizAuthoring } from "./useQuizAuthoring";
import { QuizDeliveryRules, QuizMoreRules } from "./QuizRules";
import { QuestionEditor } from "./QuestionEditor";
import { QuizAlerts, QuizConfirmModals } from "./QuizAlerts";
import { QuizClassicHeader } from "./QuizClassicHeader";
import { PublishChangesButton } from "./PublishChangesButton";

/** The quiz builder's cards (the classic look). */
export function QuizClassicLook({ authoring }: { authoring: QuizAuthoring }) {
  // Which button started the attach, so only that one says what it is doing.
  const [attachAs, setAttachAs] = useState<"draft" | "published">("published");
  // A draft quiz saves its edits; only a published one publishes them.
  const savesDraft =
    !authoring.forNote &&
    Boolean(authoring.quiz.data) &&
    authoring.quiz.data?.status !== "published";
  const attachPending =
    authoring.create.isPending ||
    authoring.publish.isPending ||
    authoring.assign.isPending;
  // Render: Unified Quiz Authoring Panel
  return (
    <div data-quiz-surface="" className="space-y-3 sm:space-y-5 text-(--text)">
      <QuizClassicHeader authoring={authoring} />

      {authoring.quiz.isLoading &&
      !authoring.quiz.data &&
      !authoring.lastLoadedQuizIdRef.current ? (
        <div className="my-8">
          <QuizAuthoringLoadingSkeleton />
        </div>
      ) : null}

      {!authoring.quizId ||
      authoring.quiz.data ||
      authoring.lastLoadedQuizIdRef.current ? (
        <div className="space-y-3 sm:space-y-5">
          {/* Card 1: Quiz Details */}
          <ElevatedCard
            as="div"
            className="le-card p-2.5 sm:p-6 @max-2xl/quiz-panel:p-2.5"
          >
            <div className="flex items-center justify-between gap-2 sm:gap-3 mb-3 sm:mb-4">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-(--text) tracking-tight">
                  Assessment details
                </h3>
                <p className="mt-0.5 text-xs text-(--muted)">
                  {authoring.quizId
                    ? "Title, description, and student instructions auto-save as you type."
                    : "Your draft stays in this browser until you save or publish the quiz."}
                </p>
              </div>
              {authoring.quizId ? (
                <AutoSaveIndicator status={authoring.detailsSaveStatus} />
              ) : authoring.createSaveStatus ? (
                <AutoSaveIndicator status={authoring.createSaveStatus} />
              ) : (
                <span role="status" className="text-xs text-(--muted)">
                  Saved in this browser
                </span>
              )}
            </div>

            {/* Shown, not editable, without quiz.settings.update. */}
            <div
              inert={!authoring.editsDetails}
              className={`space-y-3 sm:space-y-4 ${authoring.editsDetails ? "" : "opacity-60"}`}
            >
              <label className="block">
                <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                  Quiz title{" "}
                  <span className="text-(--accent-ink,var(--accent))">*</span>
                </span>
                <input
                  value={authoring.quizTitle}
                  onChange={(event) => {
                    authoring.setQuizTitle(event.target.value);
                    if (authoring.quizId) {
                      authoring.scheduleAutoSaveDetails(event.target.value);
                    }
                  }}
                  onBlur={() => {
                    if (authoring.quizId && authoring.saveMode !== "page") {
                      authoring.flushDetailsPersistence();
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !authoring.quizId) {
                      event.preventDefault();
                    }
                  }}
                  className={`${inputClass} w-full`}
                  placeholder="Quiz title"
                  autoFocus={
                    !authoring.quizId &&
                    (!authoring.courseId || !authoring.lessonId)
                  }
                />
              </label>

              <label className="block">
                <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                  Description{" "}
                  <span className="text-(--muted) font-normal">(optional)</span>
                </span>
                <textarea
                  value={authoring.description}
                  onChange={(event) => {
                    authoring.setDescription(event.target.value);
                    if (authoring.quizId) {
                      authoring.scheduleAutoSaveDetails(
                        undefined,
                        event.target.value,
                      );
                    }
                  }}
                  onBlur={() => {
                    if (authoring.quizId && authoring.saveMode !== "page") {
                      authoring.flushDetailsPersistence();
                    }
                  }}
                  rows={2}
                  className={`${textareaClass} w-full resize-y`}
                  placeholder="Tell learners what this assessment covers"
                />
              </label>

              <div>
                <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                  Instructions{" "}
                  <span className="text-(--muted) font-normal">(optional)</span>
                </span>
                <QuizRichTextField
                  label="Quiz instructions"
                  value={authoring.instructions}
                  onChange={(val) => {
                    authoring.setInstructions(val);
                    if (authoring.quizId) {
                      authoring.scheduleAutoSaveDetails(
                        undefined,
                        undefined,
                        val,
                      );
                    }
                  }}
                  documentId={`quiz-${authoring.quizId ?? "draft"}-instructions`}
                  placeholder="Tell learners how to complete this quiz"
                  minHeight="min-h-20"
                />
              </div>
            </div>
          </ElevatedCard>

          {/* Card 2: Questions with In-Place Curriculum-Style Accordion Authoring */}
          <ElevatedCard
            as="div"
            className="le-card p-2.5 sm:p-6 @max-2xl/quiz-panel:p-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-4">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-(--text) tracking-tight">
                  Questions ({authoring.editableQuestions.length})
                </h3>
                <p className="mt-0.5 text-xs text-(--muted)">
                  Each question can be edited in place. Click any question to
                  expand or collapse.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[color-mix(in_srgb,var(--text)_8%,var(--surface))] px-2.5 py-0.5 sm:py-1 text-[0.7rem] sm:text-[0.72rem] font-semibold text-(--text-secondary)">
                  {authoring.editableQuestions.reduce(
                    (sum, q) => sum + q.points,
                    0,
                  )}{" "}
                  total points
                </span>
                <span className="rounded-full bg-[color-mix(in_srgb,var(--text)_8%,var(--surface))] px-2.5 py-0.5 sm:py-1 text-[0.7rem] sm:text-[0.72rem] font-semibold text-(--text-secondary)">
                  {authoring.hasUnpublishedChanges ||
                  authoring.noteQuizHasUnpublishedChanges
                    ? "Unpublished changes"
                    : authoring.version?.publishedAt
                      ? "Published version"
                      : "Draft version"}
                </span>
              </div>
            </div>

            <div className="space-y-2 sm:space-y-2.5">
              {authoring.editableQuestions.map((question, index) => {
                const isCurrentlyEditing =
                  authoring.editingQuestionId === question.id;
                const typeMeta = getQuestionTypeMeta(question.questionType);
                const correctCount = question.options.filter(
                  (option) => option.isCorrect,
                ).length;
                // One line of plain text: the formatting marks of the
                // question ("**", backticks) are not part of its summary.
                const promptSummary = markdownToPlainText(
                  stripHtml(question.prompt),
                );

                return (
                  <div
                    key={question.id}
                    className={`rounded-[10px] sm:rounded-[12px] border transition-all overflow-hidden shadow-[var(--card-compact-shadow)] ${
                      isCurrentlyEditing
                        ? "border-(--accent) bg-[color-mix(in_srgb,var(--accent)_4%,var(--surface))]"
                        : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,var(--canvas))] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)]"
                    }`}
                  >
                    {/* Collapsed Header: Click to expand / collapse */}
                    <div
                      className="flex items-center justify-between gap-2.5 px-3 py-2.5 sm:px-4 sm:py-3 sm:@max-md/quiz-panel:flex-wrap cursor-pointer select-none"
                      onClick={() =>
                        authoring.handleToggleExpandQuestion(question)
                      }
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 sm:@max-md/quiz-panel:basis-full">
                        <span className="flex size-5.5 sm:size-6 shrink-0 items-center justify-center rounded-md text-(--muted) opacity-60">
                          <DotsSixVertical size={16} />
                        </span>
                        <span className="flex size-5.5 sm:size-6 shrink-0 items-center justify-center rounded-full bg-(--accent)/15 text-[0.7rem] sm:text-xs font-bold text-(--accent-ink,var(--accent))">
                          {index + 1}
                        </span>
                        <p className="text-xs sm:text-sm font-semibold text-(--text) truncate">
                          {promptSummary || "Untitled question"}
                        </p>
                        {isCurrentlyEditing && (
                          <span className="rounded-full bg-(--accent)/15 px-2 py-0.5 text-[0.65rem] sm:text-[0.68rem] font-bold text-(--accent-ink,var(--accent)) shrink-0">
                            Editing
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <span className="rounded-md bg-[color-mix(in_srgb,var(--text)_8%,var(--surface))] px-1.5 sm:px-2 py-0.5 text-[0.7rem] font-medium text-(--text-secondary) capitalize">
                          {typeMeta.label}
                        </span>
                        <span className="rounded-md bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))] px-1.5 sm:px-2 py-0.5 text-[0.7rem] font-semibold text-(--accent-ink,var(--accent))">
                          {question.points}{" "}
                          {question.points === 1 ? "pt" : "pts"}
                        </span>
                        <span className="hidden md:inline-block @max-2xl/quiz-panel:hidden text-[0.72rem] text-(--muted)">
                          {question.questionType === "short_answer"
                            ? "Free response"
                            : `${correctCount} correct choice${correctCount === 1 ? "" : "s"}`}
                        </span>
                        <button
                          type="button"
                          hidden={!authoring.editsQuestions}
                          disabled={authoring.deleteQuestion.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            authoring.removeQuestion(question);
                          }}
                          aria-label={`Delete question ${index + 1}`}
                          className="flex size-7 items-center justify-center rounded-lg text-(--muted) hover:bg-rose-500/10 hover:text-rose-500 transition-colors cursor-pointer disabled:opacity-40"
                          title="Delete question"
                        >
                          <Trash size={14} />
                        </button>
                        <button
                          type="button"
                          className={`flex size-7 items-center justify-center rounded-lg text-(--muted) hover:text-(--text) transition-transform duration-200 cursor-pointer ${
                            isCurrentlyEditing ? "rotate-180 text-(--text)" : ""
                          }`}
                          aria-label={
                            isCurrentlyEditing
                              ? "Collapse question"
                              : "Expand question"
                          }
                        >
                          <CaretDown size={15} weight="bold" />
                        </button>
                      </div>
                    </div>

                    {/* In-Place Expanded Editor for this question */}
                    {isCurrentlyEditing && (
                      <QuestionEditor
                        authoring={authoring}
                        question={question}
                        embedded={false}
                      />
                    )}
                  </div>
                );
              })}

              {!authoring.editableQuestions.length && (
                <div className="py-7 sm:py-9 text-center text-xs sm:text-sm text-(--muted) border border-dashed border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-xl bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))]">
                  <p className="font-semibold text-(--text-secondary)">
                    No questions added yet.
                  </p>
                  <p className="mt-1 text-xs text-(--muted)">
                    Click &quot;Add question&quot; below to add your first
                    assessment question.
                  </p>
                </div>
              )}
            </div>

            {/* Add Question Button (Course Curriculum Style) */}
            <div
              hidden={!authoring.editsQuestions}
              className="mt-3 pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
            >
              <button
                type="button"
                onClick={() => authoring.handleAddNewQuestion()}
                disabled={authoring.create.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,var(--surface))] px-3 py-1.5 text-xs font-semibold text-(--accent-ink,var(--accent)) hover:bg-[color-mix(in_srgb,var(--accent)_12%,var(--surface))] hover:border-(--accent) transition-all cursor-pointer disabled:opacity-50"
              >
                <Plus size={13} weight="bold" />
                <span>Add question</span>
              </button>
              {authoring.aiAvailable &&
              authoring.effectiveCourseId &&
              authoring.effectiveLessonId ? (
                <div className="mt-2.5">
                  <QuizAiWriter
                    courseId={authoring.effectiveCourseId}
                    lessonId={authoring.effectiveLessonId}
                    existingPrompts={authoring.editableQuestions.map(
                      (question) => question.prompt,
                    )}
                    onResult={(result) => void authoring.addAiQuestions(result)}
                  />
                </div>
              ) : null}
            </div>
          </ElevatedCard>

          {/* A note's quiz: its draft's Publish, without the lesson parts. */}
          {authoring.forNote ? (
            <ElevatedCard
              as="div"
              hidden={!authoring.noteQuizDraft || !authoring.publishesQuizzes}
              className="le-card space-y-3 p-2.5 sm:p-6 @max-2xl/quiz-panel:p-2.5"
            >
              {authoring.noteQuizHasUnpublishedChanges ? (
                <div
                  className={`flex items-start gap-2 rounded-lg border border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,transparent)] px-3 py-2 text-xs font-medium ${CAUTION_TEXT}`}
                >
                  <WarningCircle
                    size={15}
                    weight="bold"
                    className="mt-px shrink-0"
                  />
                  <span>{UNPUBLISHED_CHANGES_NOTICE}</span>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <PublishChangesButton
                  authoring={authoring}
                  label={
                    authoring.noteQuizHasUnpublishedChanges
                      ? "Publish changes"
                      : "Publish"
                  }
                />
                <p className="max-w-md text-[0.72rem] leading-relaxed text-(--muted)">
                  {authoring.noteQuizHasUnpublishedChanges
                    ? "Learners checking themselves in the note get the new questions."
                    : "Learners see the quiz in the note once it is published."}
                </p>
              </div>
            </ElevatedCard>
          ) : null}

          {/* Card 4: Course Assignment & Delivery Rules */}
          <ElevatedCard
            as="div"
            hidden={authoring.forNote}
            className="le-card p-2.5 sm:p-6 @max-2xl/quiz-panel:p-2.5"
          >
            <div className="flex items-center justify-between gap-2 sm:gap-3 mb-3 sm:mb-4">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-(--text) tracking-tight">
                  Course assignment & delivery rules
                </h3>
                <p className="mt-0.5 text-xs text-(--muted)">
                  Attach this quiz to a course lesson and configure assessment
                  delivery rules.{" "}
                  {authoring.quizId
                    ? "Changes auto-save as you type."
                    : "Changes are kept in this browser until you save the quiz."}
                </p>
              </div>
              {authoring.quizId ? (
                <AutoSaveIndicator status={authoring.assignmentSaveStatus} />
              ) : (
                <span role="status" className="text-xs text-(--muted)">
                  Saved in this browser
                </span>
              )}
            </div>

            {/* Target Course & Lesson Pickers (when in standalone mode) */}
            {!authoring.courseId || !authoring.lessonId ? (
              <div className="mb-4 rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))] p-3 sm:p-4">
                <span className="block text-xs font-bold text-(--text) mb-2.5 uppercase tracking-wider">
                  Attach to Course & Lesson
                </span>
                <div className="grid gap-2.5 sm:gap-3 sm:grid-cols-2 @max-2xl/quiz-panel:grid-cols-1">
                  <label className="block">
                    <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                      Target course
                    </span>
                    <ThemedSelect
                      value={authoring.selectedCourseId}
                      onValueChange={(val) => {
                        authoring.setSelectedCourseId(val);
                        authoring.setSelectedLessonId("");
                      }}
                      options={authoring.courseOptions}
                      searchable
                      searchPlaceholder="Search courses..."
                      defaultLimit={5}
                      ariaLabel="Target course"
                      triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                      Target lesson
                    </span>
                    {authoring.isLessonsLoading ? (
                      <CenteredLoadingSpinner
                        label="Loading lessons"
                        className="min-h-10 w-full"
                        size={18}
                      />
                    ) : (
                      <ThemedSelect
                        value={authoring.selectedLessonId}
                        onValueChange={(val) => {
                          if (authoring.isLessonsError) {
                            authoring.courseEditor.refetch();
                            authoring.courseOverview.refetch();
                            return;
                          }
                          authoring.setSelectedLessonId(val);
                        }}
                        options={authoring.lessonOptions}
                        searchable
                        searchPlaceholder="Search lessons..."
                        defaultLimit={10}
                        disabled={
                          !authoring.effectiveCourseId ||
                          (!authoring.isLessonsError &&
                            Boolean(authoring.courseSections) &&
                            authoring.courseSections!.every(
                              (s) => (s.lessons ?? []).length === 0,
                            ))
                        }
                        ariaLabel="Target lesson"
                        triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
                      />
                    )}
                    {authoring.isLessonsError ? (
                      <button
                        type="button"
                        onClick={() => {
                          authoring.courseEditor.refetch();
                          authoring.courseOverview.refetch();
                        }}
                        className="mt-1.5 text-xs font-medium text-amber-500 hover:text-amber-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                      >
                        Failed to load lessons. Click to retry.
                      </button>
                    ) : null}
                  </label>
                </div>
              </div>
            ) : (
              <div className="mb-4 flex items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 py-2 text-xs font-medium text-(--text)">
                <BookOpen
                  size={15}
                  className="text-(--accent-ink,var(--accent)) shrink-0"
                />
                <span>
                  Attached to lesson:{" "}
                  <strong className="font-semibold text-(--text)">
                    {authoring.lessonTitle || "Course Lesson"}
                  </strong>
                </span>
              </div>
            )}

            {authoring.effectiveCourseId && authoring.effectiveLessonId ? (
              <div className="space-y-3 sm:space-y-4">
                {authoring.assignment ? (
                  authoring.assignment.quizId === authoring.quizId ? (
                    <div
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                        authoring.hasUnpublishedChanges ||
                        authoring.lessonOnOlderVersion
                          ? `border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,transparent)] ${CAUTION_TEXT}`
                          : "bg-emerald-500/10 border-emerald-500/20 text-emerald-500"
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {authoring.hasUnpublishedChanges ||
                        authoring.lessonOnOlderVersion ? (
                          <WarningCircle
                            size={15}
                            weight="bold"
                            className="mt-px shrink-0"
                          />
                        ) : (
                          <CheckCircle
                            size={15}
                            weight="bold"
                            className="mt-px shrink-0"
                          />
                        )}
                        {/* Said plainly, because it was not: the banner
                            used to read "active and auto-saving" while
                            learners went on getting the old questions. */}
                        <span>
                          {authoring.hasUnpublishedChanges
                            ? UNPUBLISHED_CHANGES_NOTICE
                            : authoring.lessonOnOlderVersion
                              ? "A newer version of this quiz is published, but this lesson is still on an older one."
                              : "This quiz is assigned to this lesson, and learners get its latest published version."}
                        </span>
                      </div>
                      <button
                        type="button"
                        hidden={!authoring.editsSettings}
                        onClick={() => authoring.setShowDetachConfirm(true)}
                        disabled={authoring.deleteAssignmentMutation.isPending}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-rose-500 hover:bg-rose-500/10 cursor-pointer transition-colors shrink-0"
                        title="Detach quiz from this lesson"
                      >
                        <Trash size={12} weight="bold" />
                        <span>Detach</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-xs font-medium text-amber-500">
                      <WarningCircle
                        size={15}
                        weight="fill"
                        className="shrink-0"
                      />
                      <span>
                        This lesson currently has &quot;
                        {"quizTitle" in authoring.assignment &&
                        typeof authoring.assignment.quizTitle === "string"
                          ? authoring.assignment.quizTitle
                          : "another quiz"}
                        &quot; assigned. Assigning this quiz will replace it.
                      </span>
                    </div>
                  )
                ) : null}

                {/* The delivery rules take quiz.settings.update; without it
                    they are shown, not editable. */}
                <QuizDeliveryRules authoring={authoring} compact={false} />

                {/* Free Preview Toggle & Standalone Pricing Note */}
                <div className="rounded-[10px] sm:rounded-[12px] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] p-3 sm:p-4 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] space-y-3">
                  <div>
                    <span className="block text-xs font-bold text-(--text) tracking-tight mb-1">
                      Free Preview & Access
                    </span>
                    <p className="text-[0.7rem] sm:text-xs text-(--muted) m-0">
                      {authoring.lessonPreviewElsewhere ??
                        "Configure whether prospective learners can preview and take this quiz before purchasing."}
                    </p>
                  </div>

                  <div
                    hidden={
                      !authoring.editsLessonPreview ||
                      Boolean(authoring.lessonPreviewElsewhere)
                    }
                    className="flex items-center justify-between border border-[color-mix(in_srgb,var(--text)_10%,transparent)] rounded-[8px] px-3 py-2 bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))]"
                  >
                    <div className="pr-3">
                      <strong className="block mb-0.5 text-(--text) text-[0.88rem] font-[650]">
                        Free Preview
                      </strong>
                      <p className="m-0 text-(--muted) text-[0.78rem]">
                        Allow prospective students to view and attempt this quiz
                        before enrolling or purchasing.
                      </p>
                    </div>
                    <SettingsToggle
                      checked={Boolean(authoring.currentLesson?.isPreview)}
                      onChange={authoring.setLessonPreview}
                      label="Toggle Free Preview"
                    />
                  </div>

                  <div className="flex items-center gap-2 rounded-[8px] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-2.5 border border-[color-mix(in_srgb,var(--accent)_20%,transparent)] text-xs text-(--text-secondary)">
                    <Info
                      size={16}
                      weight="bold"
                      className="text-(--accent-ink,var(--accent)) shrink-0"
                    />
                    <span>
                      Standalone pricing for this quiz is configured in the
                      course <strong>Pricing</strong> tab.
                    </span>
                  </div>
                </div>

                <QuizMoreRules authoring={authoring} compact={false} />

                <div className="pt-2 sm:pt-3 flex flex-wrap items-center gap-3">
                  {!authoring.quizId && authoring.createsQuizzes ? (
                    <Button
                      onClick={() => authoring.persistBrowserDraft()}
                      disabled={
                        !authoring.canPersistBrowserDraft ||
                        authoring.create.isPending
                      }
                      motion="static"
                      className="h-9.5 sm:h-10 border border-(--accent)/35 bg-(--accent)/10 px-4 sm:px-5 text-xs sm:text-sm text-(--accent-ink,var(--accent)) shadow-none hover:bg-(--accent)/20"
                    >
                      {authoring.create.isPending
                        ? "Saving quiz..."
                        : "Save draft"}
                    </Button>
                  ) : null}
                  {authoring.hasUnpublishedChanges ||
                  authoring.lessonOnOlderVersion ? (
                    <div
                      hidden={!authoring.mayUpdateLessonVersion}
                      className="flex flex-wrap items-center gap-x-3 gap-y-2"
                    >
                      {authoring.hasUnpublishedChanges ? (
                        <PublishChangesButton
                          authoring={authoring}
                          label={
                            savesDraft ? "Save changes" : "Publish changes"
                          }
                          busyLabel={savesDraft ? "Saving…" : undefined}
                          icon={
                            savesDraft ? (
                              <FloppyDisk size={15} weight="bold" />
                            ) : undefined
                          }
                        />
                      ) : (
                        <PublishChangesButton
                          authoring={authoring}
                          label="Use latest version"
                          onClick={() =>
                            authoring.latestPublishedVersion &&
                            authoring.moveLessonToVersion(
                              authoring.latestPublishedVersion.id,
                            )
                          }
                        />
                      )}
                      <p className="max-w-md text-[0.72rem] leading-relaxed text-(--muted)">
                        Learners halfway through the quiz finish it on the
                        questions they started with. New attempts get the new
                        questions. Attempts already handed in keep their marks.
                      </p>
                    </div>
                  ) : authoring.assignment &&
                    authoring.assignment.quizId === authoring.quizId ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-2 text-xs sm:text-sm font-semibold text-emerald-500">
                      <CheckCircle size={16} weight="bold" />
                      <span>Assigned to lesson</span>
                    </span>
                  ) : authoring.mayPublishAndAssign ? (
                    <>
                      {!authoring.version?.publishedAt ? (
                        // New things start as a draft: "Save as draft" is
                        // the main button, "Publish & assign" the second.
                        <>
                          <Button
                            onClick={() => {
                              setAttachAs("draft");
                              authoring.publishAndAssign("draft");
                            }}
                            disabled={
                              !authoring.editableQuestions.length ||
                              attachPending
                            }
                            className="h-9.5 sm:h-10 px-4 sm:px-5 font-semibold text-xs sm:text-sm"
                          >
                            {attachPending && attachAs === "draft" ? (
                              <>
                                <CircleNotch
                                  size={15}
                                  className="animate-spin mr-2"
                                />
                                Attaching…
                              </>
                            ) : (
                              "Save as draft"
                            )}
                          </Button>
                          <Button
                            variant="quiet"
                            onClick={() => {
                              setAttachAs("published");
                              authoring.publishAndAssign();
                            }}
                            disabled={
                              !authoring.editableQuestions.length ||
                              attachPending
                            }
                            className="h-9.5 sm:h-10 px-4 sm:px-5 font-semibold text-xs sm:text-sm"
                          >
                            {attachPending && attachAs === "published" ? (
                              <>
                                <CircleNotch
                                  size={15}
                                  className="animate-spin mr-2"
                                />
                                {authoring.create.isPending
                                  ? "Saving quiz..."
                                  : "Assigning..."}
                              </>
                            ) : (
                              "Publish & assign"
                            )}
                          </Button>
                        </>
                      ) : (
                        <Button
                          onClick={() => authoring.publishAndAssign()}
                          disabled={
                            !authoring.editableQuestions.length || attachPending
                          }
                          className="h-9.5 sm:h-10 px-4 sm:px-5 font-semibold text-xs sm:text-sm"
                        >
                          {attachPending ? (
                            <>
                              <CircleNotch
                                size={15}
                                className="animate-spin mr-2"
                              />
                              {authoring.create.isPending
                                ? "Saving quiz..."
                                : "Assigning..."}
                            </>
                          ) : (
                            "Assign to lesson"
                          )}
                        </Button>
                      )}
                    </>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_15%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))] p-4 sm:p-5 text-center">
                <p className="text-xs sm:text-sm text-(--muted)">
                  Select a course and lesson above to attach this quiz and
                  configure delivery rules (passing score, attempts, timer,
                  etc.).
                </p>
                {!authoring.version?.publishedAt && (
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    {!authoring.quizId && authoring.createsQuizzes ? (
                      <Button
                        onClick={() => authoring.persistBrowserDraft()}
                        disabled={
                          !authoring.canPersistBrowserDraft ||
                          authoring.create.isPending
                        }
                        motion="static"
                        className="h-9 border border-(--accent)/35 bg-(--accent)/10 px-4 text-xs text-(--accent-ink,var(--accent)) shadow-none hover:bg-(--accent)/20"
                      >
                        {authoring.create.isPending
                          ? "Saving quiz..."
                          : "Save draft"}
                      </Button>
                    ) : null}
                    <Button
                      hidden={!authoring.mayPublishAndAssign}
                      onClick={() => authoring.publishAndAssign()}
                      disabled={
                        !authoring.editableQuestions.length ||
                        authoring.create.isPending ||
                        authoring.publish.isPending
                      }
                      className="h-9 px-4 text-xs font-semibold"
                    >
                      {authoring.create.isPending ||
                      authoring.publish.isPending ? (
                        <>
                          <CircleNotch
                            size={14}
                            className="animate-spin mr-1.5"
                          />
                          {authoring.create.isPending
                            ? "Saving quiz..."
                            : "Publishing..."}
                        </>
                      ) : authoring.quizId ? (
                        "Publish version without attaching"
                      ) : (
                        "Save & publish version"
                      )}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </ElevatedCard>
        </div>
      ) : null}

      <QuizAlerts authoring={authoring} />
      <QuizConfirmModals authoring={authoring} />
    </div>
  );
}
