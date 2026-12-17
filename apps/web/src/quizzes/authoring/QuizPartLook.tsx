import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { FloppyDiskIcon as FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { Button, buttonClassName } from "../../components/Button";
import { StateButton } from "../../components/StateButton";
import { StatusWord } from "../../components/lesson-editor/chips";
import { DescribedSelect } from "../../components/lesson-editor/DescribedSelect";
import { SettingsToggle } from "../../settings/SettingsControls";
import { QuizRichTextField } from "../QuizRichTextField";
import { markdownToPlainText } from "../../learning/discussion-editor/types";
import { QuizAuthoringLoadingSkeleton } from "../QuizAuthoringLoadingSkeleton";
import { QuizAiWriter } from "../ai/QuizAiTools";
import {
  AddQuestionChoices,
  QUESTION_TYPE_LABELS,
} from "../part/AddQuestionChoices";
import { QuizDetailsFold, QuizDetailsToggle } from "../part/QuizDetailsFold";
import { QuizPartHeader } from "../part/QuizPartHeader";
import { QuizReadingSheet } from "../part/QuizReadingSheet";
import { QuizSummaryStrip } from "../part/QuizSummaryStrip";
import { QuizSettingsBody } from "../part/QuizSettingsBody";
import { QuizSwitcher } from "../part/QuizSwitcher";
import {
  NOTE_QUESTION_TYPES,
  textareaClass,
  stripHtml,
} from "./quizAuthoringModel";
import { quizQuestionProblem } from "../quizBuilderDraft";
import { AutoSaveIndicator } from "./AutoSaveIndicator";
import { type QuizAuthoring } from "./useQuizAuthoring";
import {
  QuizAdditionalSettings,
  QuizDeliveryRules,
  QuizRequiredCard,
} from "./QuizRules";
import { QuestionEditor } from "./QuestionEditor";
import { QuizAlerts, QuizConfirmModals } from "./QuizAlerts";

const VISIBILITY_OPTIONS = [
  {
    value: "published",
    label: "Published",
    description: "Learners can open this quiz.",
    tone: "live",
  },
  {
    value: "draft",
    label: "Draft (Hidden)",
    description: "Only staff can see it.",
    tone: "draft",
  },
] as const;

/**
 * The part look (the Edit lesson page and the note's builder panel): the
 * reading sheet of questions, Add question row, top Quiz details fold, and
 * the settings drawn into `settingsContainer`.
 */
export function QuizPartLook({ authoring }: { authoring: QuizAuthoring }) {
  // A local, so the visibility switch's callback keeps its narrowing.
  const quizId = authoring.quizId;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  // Which button started the attach, so only that one says what it is doing.
  const [attachAs, setAttachAs] = useState<"draft" | "published">("published");
  // A question the author asked to jump to, scrolled to once it is drawn.
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!jumpTo) return;
    const row = surfaceRef.current?.querySelector(
      `[data-quiz-question-id="${CSS.escape(jumpTo)}"]`,
    );
    if (!row) return;
    row.scrollIntoView({ block: "start" });
    setJumpTo(null);
  }, [jumpTo, authoring.editingQuestionId]);

  const ready = Boolean(
    !authoring.quizId ||
    authoring.quiz.data ||
    authoring.lastLoadedQuizIdRef.current,
  );
  const openQuestion = authoring.editableQuestions.find(
    (question) => question.id === authoring.editingQuestionId,
  );
  const totalPoints = authoring.editableQuestions.reduce(
    (sum, question) => sum + question.points,
    0,
  );
  const assignedHere = Boolean(
    authoring.assignment && authoring.assignment.quizId === authoring.quizId,
  );
  const published = authoring.quiz.data?.status === "published";
  const onLesson =
    !authoring.forNote &&
    Boolean(authoring.effectiveCourseId && authoring.effectiveLessonId);
  // New things start as a draft: on the lesson, before it is attached,
  // "Save as draft" is the main button and "Publish" the second.
  const draftFirst =
    onLesson &&
    authoring.mayPublishAndAssign &&
    !assignedHere &&
    !authoring.version?.publishedAt;
  const attachPending =
    authoring.create.isPending ||
    authoring.publish.isPending ||
    authoring.assign.isPending;
  // Attached, but hidden from learners until it is shown.
  const draftWord =
    assignedHere && authoring.quiz.data && !published
      ? "Draft, learners cannot see it"
      : "Draft";
  const unpublishedChanges = Boolean(
    authoring.hasUnpublishedChanges ||
    authoring.noteQuizHasUnpublishedChanges ||
    authoring.lessonOnOlderVersion,
  );

  // The one primary action: publish what waits, or "Publish" before the
  // first publish. Rests as "Published" while nothing waits. Keyed by
  // quizId so resolving a lesson's quiz after mount does not announce.
  const primaryAction = (() => {
    const cls = authoring.settingsOpen ? "flex-1 justify-center" : "";
    const key = authoring.quizId ?? "new";
    if (authoring.forNote) {
      if (!authoring.publishesQuizzes) return null;
      const resting = !authoring.noteQuizDraft;
      return (
        <StateButton
          key={key}
          resting={resting}
          busy={authoring.publishingChanges}
          disabled={!authoring.editableQuestions.length}
          activeLabel={
            authoring.latestPublishedVersion ? "Publish changes" : "Publish"
          }
          restingLabel={
            published ? "Published" : "Draft, learners cannot see it"
          }
          busyLabel="Publishing..."
          name="Publish changes"
          activeIcon={UploadSimple}
          restingIcon={Check}
          onClick={authoring.publishChanges}
          className={cls}
        />
      );
    }
    // A draft quiz saves its edits; only a published one publishes them.
    const savesDraft =
      !authoring.forNote && Boolean(authoring.quiz.data) && !published;
    if (authoring.hasUnpublishedChanges || authoring.lessonOnOlderVersion) {
      if (!authoring.mayUpdateLessonVersion) return null;
      return (
        <StateButton
          key={key}
          resting={false}
          busy={authoring.publishingChanges}
          disabled={!authoring.editableQuestions.length}
          activeLabel={savesDraft ? "Save changes" : "Publish changes"}
          restingLabel="Published"
          busyLabel={savesDraft ? "Saving…" : "Publishing..."}
          name={savesDraft ? "Save changes" : "Publish changes"}
          activeIcon={savesDraft ? FloppyDisk : UploadSimple}
          restingIcon={Check}
          onClick={
            authoring.hasUnpublishedChanges
              ? authoring.publishChanges
              : () =>
                  authoring.latestPublishedVersion &&
                  authoring.moveLessonToVersion(
                    authoring.latestPublishedVersion.id,
                  )
          }
          className={cls}
        />
      );
    }
    if (assignedHere) {
      // Not read yet: say nothing rather than the wrong thing.
      if (!authoring.quiz.data) return null;
      if (!published) {
        if (!authoring.publishesQuizzes || !quizId) return null;
        return (
          <StateButton
            key={key}
            resting={false}
            busy={authoring.setQuizStatus.isPending}
            activeLabel="Show to learners"
            restingLabel="Published"
            busyLabel="Showing..."
            name="Show to learners"
            activeIcon={Eye}
            restingIcon={Check}
            onClick={() =>
              authoring.setQuizStatus.mutate(
                { id: quizId, status: "published" },
                { onSuccess: () => authoring.onPublished?.() },
              )
            }
            className={cls}
          />
        );
      }
      return (
        <StateButton
          key={key}
          resting
          activeLabel="Publish changes"
          restingLabel="Published"
          name="Publish changes"
          activeIcon={UploadSimple}
          restingIcon={Check}
          onClick={authoring.publishChanges}
          className={cls}
        />
      );
    }
    if (!authoring.mayPublishAndAssign) return null;
    if (draftFirst) {
      return (
        <StateButton
          key={key}
          resting={false}
          busy={attachPending && attachAs === "draft"}
          disabled={!authoring.editableQuestions.length || attachPending}
          activeLabel="Save as draft"
          restingLabel="Draft, learners cannot see it"
          busyLabel="Attaching…"
          name="Save as draft"
          activeIcon={FloppyDisk}
          restingIcon={Check}
          onClick={() => {
            setAttachAs("draft");
            authoring.publishAndAssign("draft");
          }}
          className={cls}
        />
      );
    }
    return (
      <StateButton
        key={key}
        resting={false}
        busy={attachPending && attachAs === "published"}
        disabled={!authoring.editableQuestions.length || attachPending}
        activeLabel="Publish"
        restingLabel="Published"
        busyLabel="Publishing..."
        name="Publish"
        activeIcon={UploadSimple}
        restingIcon={Check}
        onClick={() => {
          setAttachAs("published");
          authoring.publishAndAssign();
        }}
        className={cls}
      />
    );
  })();

  const secondaryAction = onLesson ? (
    draftFirst ? (
      <Button
        variant="helper"
        elevation="flat"
        onClick={() => {
          setAttachAs("published");
          authoring.publishAndAssign();
        }}
        disabled={!authoring.editableQuestions.length || attachPending}
        className={
          authoring.settingsOpen ? "h-10! flex-1 justify-center" : "h-10!"
        }
      >
        <UploadSimple size={16} weight="bold" aria-hidden="true" />
        {attachPending && attachAs === "published" ? "Publishing…" : "Publish"}
      </Button>
    ) : null
  ) : !authoring.quizId && authoring.createsQuizzes ? (
    <Button
      variant="quiet"
      elevation="flat"
      onClick={() => authoring.persistBrowserDraft()}
      disabled={!authoring.canPersistBrowserDraft || authoring.create.isPending}
    >
      {authoring.create.isPending ? "Saving quiz..." : "Save draft"}
    </Button>
  ) : null;

  const whereItStands = authoring.settingsOpen ? (
    <div className="grid gap-2.5 rounded-[10px] bg-(--main-surface) p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {published ? (
          <StatusWord tone="live">Published</StatusWord>
        ) : (
          <StatusWord tone="draft">{draftWord}</StatusWord>
        )}
        {unpublishedChanges ? (
          <StatusWord tone="changes">Unpublished changes</StatusWord>
        ) : null}
      </div>
      {authoring.previewHref || primaryAction || secondaryAction ? (
        <div className="flex flex-wrap items-center gap-2">
          {authoring.previewHref ? (
            <a
              href={authoring.previewHref}
              target="_blank"
              rel="noreferrer"
              className={buttonClassName({
                variant: "helper",
                elevation: "flat",
                className: "h-9! gap-1.5! px-3! text-[0.8125rem]!",
              })}
            >
              <Eye size={15} weight="bold" aria-hidden="true" />
              Preview
            </a>
          ) : null}
          {primaryAction}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  ) : null;

  const visibility =
    quizId && authoring.quiz.data && authoring.publishesQuizzes ? (
      <DescribedSelect
        ariaLabel="Quiz visibility"
        value={
          authoring.quiz.data.status === "published" ? "published" : "draft"
        }
        onValueChange={(val) => {
          if (val !== "draft" && val !== "published") return;
          if (val === authoring.quiz.data?.status) return;
          authoring.setQuizStatus.mutate(
            { id: quizId, status: val },
            { onSuccess: () => authoring.onPublished?.() },
          );
        }}
        options={VISIBILITY_OPTIONS}
        disabled={authoring.setQuizStatus.isPending}
        onPanel
      />
    ) : null;

  const freePreview = onLesson ? (
    <div className="grid gap-2">
      <div
        hidden={
          !authoring.editsLessonPreview ||
          Boolean(authoring.lessonPreviewElsewhere)
        }
        className="flex items-center justify-between gap-3"
      >
        <span className="text-[0.84rem] font-semibold text-(--text)">
          Free preview
        </span>
        <SettingsToggle
          checked={Boolean(authoring.currentLesson?.isPreview)}
          onChange={authoring.setLessonPreview}
          label="Toggle Free Preview"
        />
      </div>
      <p className="m-0 text-xs text-(--muted)">
        {authoring.lessonPreviewElsewhere ??
          "Whether people who have not joined the course can take it."}
      </p>
      <p className="m-0 text-xs text-(--muted)">
        The quiz&apos;s own price is set in the course&apos;s Pricing tab.
      </p>
    </div>
  ) : null;

  const rules = onLesson ? (
    <div className="grid gap-4">
      <QuizDeliveryRules authoring={authoring} compact withoutRequired />
      <QuizAdditionalSettings authoring={authoring} />
    </div>
  ) : null;

  const required = onLesson ? <QuizRequiredCard authoring={authoring} /> : null;

  const detach =
    authoring.assignment &&
    Boolean(authoring.courseId && authoring.lessonId) &&
    authoring.editsSettings ? (
      <Button
        variant="quiet"
        elevation="flat"
        onClick={() => authoring.setShowDetachConfirm(true)}
        disabled={
          authoring.deleteAssignmentMutation.isPending ||
          authoring.deleteQuizMutation.isPending
        }
        className="h-8.5 px-3 text-[0.8125rem]"
      >
        Take quiz off this lesson
      </Button>
    ) : null;
  const remove =
    authoring.deletesQuizzes && !authoring.forNote && authoring.quizId ? (
      <Button
        variant="dangerOutline"
        elevation="flat"
        onClick={() => authoring.setShowDeleteConfirm(true)}
        disabled={
          authoring.deleteQuizMutation.isPending ||
          authoring.deleteAssignmentMutation.isPending
        }
        className="h-8.5 px-3 text-[0.8125rem]"
      >
        <Trash size={14} weight="bold" aria-hidden="true" />
        Delete quiz
      </Button>
    ) : null;

  const sheetQuestions = authoring.editableQuestions.map((question, index) => ({
    id: question.id,
    number: index + 1,
    prompt: markdownToPlainText(stripHtml(question.prompt)),
    questionType: question.questionType,
    points: question.points,
    options: question.options.map((option, optIndex) => ({
      id: option.id ?? `${question.id}-opt-${optIndex}`,
      text: option.text,
      isCorrect: option.isCorrect,
    })),
    acceptedAnswers: [] as string[],
    category: question.category ?? null,
    problem: quizQuestionProblem(question),
  }));
  const needsWork = sheetQuestions.filter((q) => q.problem !== null).length;
  const jump = (id: string) => {
    if (authoring.editingQuestionId !== id) {
      const question = authoring.editableQuestions.find(
        (item) => item.id === id,
      );
      if (question) authoring.handleToggleExpandQuestion(question);
    }
    setJumpTo(id);
  };
  const jumpRows = sheetQuestions.map((question) => ({
    id: question.id,
    title: question.prompt || "Untitled question",
    status: question.problem
      ? { tone: "changes" as const, label: "Needs work" }
      : { tone: "live" as const, label: "Ready" },
    line: question.problem
      ? question.problem.charAt(0).toUpperCase() + question.problem.slice(1)
      : QUESTION_TYPE_LABELS[question.questionType],
  }));
  const firstNeedingWork = sheetQuestions.find((q) => q.problem !== null);
  const mustKnow = sheetQuestions.filter((q) => q.category === "core").length;

  return (
    <div ref={surfaceRef} data-quiz-surface="" className="text-(--text)">
      <QuizPartHeader
        title={authoring.quizTitle}
        titlePlaceholder={authoring.lessonTitle || "Untitled quiz"}
        titleEditable={authoring.editsDetails}
        onTitleChange={(value) => {
          authoring.setQuizTitle(value);
          if (authoring.quizId) authoring.scheduleAutoSaveDetails(value);
        }}
        onTitleBlur={() => {
          if (authoring.quizId) authoring.flushDetailsPersistence();
        }}
        published={published}
        draftLabel={draftWord}
        questionCount={authoring.editableQuestions.length}
        points={totalPoints}
        unpublishedChanges={unpublishedChanges}
        saveStatus={
          authoring.quizId ? (
            <AutoSaveIndicator status={authoring.detailsSaveStatus} />
          ) : authoring.createSaveStatus ? (
            <AutoSaveIndicator status={authoring.createSaveStatus} />
          ) : (
            <span role="status">Saved in this browser</span>
          )
        }
        previewHref={authoring.previewHref}
        detailsToggle={
          <QuizDetailsToggle
            open={detailsOpen}
            controlsId={detailsId}
            onToggle={() => setDetailsOpen((was) => !was)}
          />
        }
        showPublishControls={!authoring.settingsOpen}
        secondaryAction={secondaryAction}
        primaryAction={primaryAction}
      />

      <div className="max-w-230 space-y-3 px-5 pb-20 xl:px-7">
        {authoring.quiz.isLoading &&
        !authoring.quiz.data &&
        !authoring.lastLoadedQuizIdRef.current ? (
          <QuizAuthoringLoadingSkeleton />
        ) : null}
        {ready ? (
          <>
            <QuizDetailsFold id={detailsId} open={detailsOpen}>
              <div
                inert={!authoring.editsDetails}
                className={`grid gap-3.5 ${authoring.editsDetails ? "" : "opacity-60"}`}
              >
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary)">
                    Description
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
                      if (authoring.quizId) authoring.flushDetailsPersistence();
                    }}
                    rows={2}
                    className={`${textareaClass} w-full resize-y`}
                    placeholder="What this quiz checks, in one line"
                  />
                </label>
                <div>
                  <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary)">
                    Instructions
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
                    placeholder="How to take it, for example: choose one answer for each question"
                    minHeight="min-h-20"
                  />
                </div>
              </div>
            </QuizDetailsFold>

            {authoring.editableQuestions.length ? (
              <QuizSwitcher
                triggerLabel="Jump to a question"
                listLabel="Questions in this quiz"
                quizzes={jumpRows}
                currentId={authoring.editingQuestionId}
                onSelect={jump}
              />
            ) : null}

            {authoring.editableQuestions.length ? (
              <QuizSummaryStrip
                questions={authoring.editableQuestions.length}
                points={totalPoints}
                mustKnow={mustKnow}
                required={onLesson ? authoring.required : undefined}
                needsWork={needsWork}
                onNeedsWork={
                  firstNeedingWork ? () => jump(firstNeedingWork.id) : undefined
                }
              />
            ) : null}

            <QuizReadingSheet
              questions={sheetQuestions}
              editingId={authoring.editingQuestionId}
              canEdit={authoring.editsQuestions}
              shuffled={Boolean(authoring.forNote || authoring.shuffleOptions)}
              questionKey={authoring.questionStableKey}
              onEdit={(questionId) => {
                const question = authoring.editableQuestions.find(
                  (item) => item.id === questionId,
                );
                if (question) authoring.handleToggleExpandQuestion(question);
              }}
              onLeaveEdit={authoring.leaveQuestionEdit}
              editor={
                openQuestion ? (
                  <QuestionEditor
                    authoring={authoring}
                    question={openQuestion}
                    embedded
                  />
                ) : null
              }
            />

            {authoring.editableQuestions.length ? null : (
              <div className="grid gap-1 rounded-xl bg-(--track) p-7">
                <strong className="text-[0.94rem] text-(--text)">
                  No questions yet
                </strong>
                <span className="text-[0.84rem] text-(--muted)">
                  Pick a type under Add a question.
                </span>
              </div>
            )}

            {authoring.editsQuestions ? (
              <AddQuestionChoices
                types={authoring.forNote ? NOTE_QUESTION_TYPES : undefined}
                disabled={authoring.create.isPending}
                onAdd={authoring.handleAddNewQuestion}
              >
                {authoring.aiAvailable &&
                authoring.effectiveCourseId &&
                authoring.effectiveLessonId ? (
                  <QuizAiWriter
                    courseId={authoring.effectiveCourseId}
                    lessonId={authoring.effectiveLessonId}
                    existingPrompts={authoring.editableQuestions.map(
                      (question) => question.prompt,
                    )}
                    onResult={(result) => void authoring.addAiQuestions(result)}
                  />
                ) : null}
              </AddQuestionChoices>
            ) : null}
          </>
        ) : null}
        <QuizAlerts authoring={authoring} />
      </div>

      {authoring.settingsContainer
        ? createPortal(
            <QuizSettingsBody
              required={required}
              whereItStands={whereItStands}
              visibility={visibility}
              freePreview={freePreview}
              rules={rules}
              rulesStatus={
                authoring.quizId && onLesson ? (
                  <AutoSaveIndicator status={authoring.assignmentSaveStatus} />
                ) : null
              }
              actions={
                detach || remove ? (
                  <>
                    {detach}
                    {remove}
                  </>
                ) : null
              }
            />,
            authoring.settingsContainer,
          )
        : null}
      <QuizConfirmModals authoring={authoring} />
    </div>
  );
}
