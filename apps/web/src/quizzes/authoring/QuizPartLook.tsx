import { createPortal } from "react-dom";
import { Button } from "../../components/Button";
import { Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { X } from "@phosphor-icons/react/X";
import { ThemedSelect } from "../../ThemedSelect";
import { SettingsToggle } from "../../settings/SettingsControls";
import { QuizRichTextField } from "../QuizRichTextField";
import { markdownToPlainText } from "../../learning/discussion-editor/types";
import { QuizAuthoringLoadingSkeleton } from "../QuizAuthoringLoadingSkeleton";
import { QuizAiWriter } from "../ai/QuizAiTools";
import { AddQuestionChoices } from "../part/AddQuestionChoices";
import { QuizDetailsFold } from "../part/QuizDetailsFold";
import { QuizPartHeader } from "../part/QuizPartHeader";
import { QuizQuestionRows } from "../part/QuizQuestionRows";
import { QuizSettingsBody } from "../part/QuizSettingsBody";
import {
  NOTE_QUESTION_TYPES,
  textareaClass,
  stripHtml,
} from "./quizAuthoringModel";
import { AutoSaveIndicator } from "./AutoSaveIndicator";
import { type QuizAuthoring } from "./useQuizAuthoring";
import { QuizDeliveryRules, QuizMoreRules } from "./QuizRules";
import { QuestionEditor } from "./QuestionEditor";
import { QuizAlerts, QuizConfirmModals } from "./QuizAlerts";
import { PublishChangesButton } from "./PublishChangesButton";

/**
 * The part look (the Edit lesson page and the note's builder panel): the
 * header, the questions as rows, Add question, the folded details, and
 * the settings drawn into `settingsContainer`.
 */
export function QuizPartLook({ authoring }: { authoring: QuizAuthoring }) {
  // A local, so the visibility switch's callback keeps its narrowing.
  const quizId = authoring.quizId;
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
  const publishIcon = <UploadSimple size={16} weight="bold" />;
  // The one primary action: publish what waits, or "Publish" before the
  // first publish. Disabled while nothing waits.
  const primaryAction = (() => {
    if (authoring.forNote) {
      if (!authoring.publishesQuizzes) return null;
      return (
        <PublishChangesButton
          authoring={authoring}
          label={
            authoring.latestPublishedVersion ? "Publish changes" : "Publish"
          }
          onClick={authoring.publishChanges}
          disabled={!authoring.noteQuizDraft}
          icon={publishIcon}
        />
      );
    }
    if (authoring.hasUnpublishedChanges || authoring.lessonOnOlderVersion) {
      if (!authoring.mayUpdateLessonVersion) return null;
      return authoring.hasUnpublishedChanges ? (
        <PublishChangesButton
          authoring={authoring}
          label="Publish changes"
          onClick={authoring.publishChanges}
          icon={publishIcon}
        />
      ) : (
        <PublishChangesButton
          authoring={authoring}
          label="Publish changes"
          onClick={() =>
            authoring.latestPublishedVersion &&
            authoring.moveLessonToVersion(authoring.latestPublishedVersion.id)
          }
          icon={publishIcon}
        />
      );
    }
    if (assignedHere)
      return (
        <PublishChangesButton
          authoring={authoring}
          label="Publish changes"
          onClick={authoring.publishChanges}
          disabled
          icon={publishIcon}
        />
      );
    if (!authoring.mayPublishAndAssign) return null;
    return (
      <PublishChangesButton
        authoring={authoring}
        label="Publish"
        onClick={() => authoring.publishAndAssign()}
        pending={
          authoring.create.isPending ||
          authoring.publish.isPending ||
          authoring.assign.isPending
        }
        icon={publishIcon}
      />
    );
  })();

  const visibility =
    quizId && authoring.quiz.data && authoring.publishesQuizzes ? (
      <div className="grid gap-1.5">
        <ThemedSelect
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
          options={[
            ["published", "Published"],
            ["draft", "Draft (Hidden)"],
          ]}
          disabled={authoring.setQuizStatus.isPending}
          ariaLabel="Quiz visibility"
          triggerClassName="!h-9 !w-full !rounded-lg !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-(--surface) !px-3 !text-sm !font-semibold !text-(--text)"
        />
        <p className="m-0 text-xs text-(--muted)">
          Learners see the quiz only while it is published.
        </p>
      </div>
    ) : null;

  const onLesson =
    !authoring.forNote &&
    Boolean(authoring.effectiveCourseId && authoring.effectiveLessonId);
  const freePreview = onLesson ? (
    <div className="grid gap-2.5">
      <p className="m-0 text-xs text-(--muted)">
        {authoring.lessonPreviewElsewhere ??
          "Whether people who have not joined the course can take it."}
      </p>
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
        The quiz&apos;s own price is set in the course&apos;s Pricing tab.
      </p>
    </div>
  ) : null;

  const rules = onLesson ? (
    <div className="grid gap-4">
      <QuizDeliveryRules authoring={authoring} compact />
      <QuizMoreRules authoring={authoring} compact />
    </div>
  ) : null;

  const detach =
    authoring.assignment &&
    Boolean(authoring.courseId && authoring.lessonId) &&
    authoring.editsSettings ? (
      <Button
        variant="quiet"
        onClick={() => authoring.setShowDetachConfirm(true)}
        disabled={
          authoring.deleteAssignmentMutation.isPending ||
          authoring.deleteQuizMutation.isPending
        }
        className="h-8.5 px-3 text-[0.8125rem]"
      >
        <X size={14} weight="bold" />
        Detach from lesson
      </Button>
    ) : null;
  const remove =
    authoring.deletesQuizzes && !authoring.forNote && authoring.quizId ? (
      <Button
        variant="danger"
        onClick={() => authoring.setShowDeleteConfirm(true)}
        disabled={
          authoring.deleteQuizMutation.isPending ||
          authoring.deleteAssignmentMutation.isPending
        }
        className="h-8.5 px-3 text-[0.8125rem]"
      >
        <Trash size={14} weight="bold" />
        Delete quiz
      </Button>
    ) : null;

  return (
    <div data-quiz-surface="" className="text-(--text)">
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
        published={authoring.quiz.data?.status === "published"}
        questionCount={authoring.editableQuestions.length}
        points={totalPoints}
        unpublishedChanges={
          authoring.hasUnpublishedChanges ||
          authoring.noteQuizHasUnpublishedChanges ||
          authoring.lessonOnOlderVersion
        }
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
        secondaryAction={
          // A lesson's quiz is attached hidden, so it stays the lesson's
          // (it is found again through the lesson); a quiz on no lesson
          // is saved as a draft.
          onLesson ? (
            authoring.mayPublishAndAssign &&
            !assignedHere &&
            !authoring.version?.publishedAt ? (
              <Button
                variant="quiet"
                onClick={() => authoring.publishAndAssign("draft")}
                disabled={
                  !authoring.editableQuestions.length ||
                  authoring.create.isPending ||
                  authoring.publish.isPending ||
                  authoring.assign.isPending
                }
              >
                Attach as draft
              </Button>
            ) : null
          ) : !authoring.quizId && authoring.createsQuizzes ? (
            <Button
              variant="quiet"
              onClick={() => authoring.persistBrowserDraft()}
              disabled={
                !authoring.canPersistBrowserDraft || authoring.create.isPending
              }
            >
              {authoring.create.isPending ? "Saving quiz..." : "Save draft"}
            </Button>
          ) : null
        }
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
            <h4 className="m-0 mt-2.5 mb-3 text-[0.94rem] font-bold text-(--text)">
              Questions
            </h4>
            <QuizQuestionRows
              questions={authoring.editableQuestions.map((question) => ({
                id: question.id,
                summary: markdownToPlainText(stripHtml(question.prompt)),
                questionType: question.questionType,
                points: question.points,
              }))}
              openId={authoring.editingQuestionId}
              canEdit={authoring.editsQuestions}
              onToggle={(questionId) => {
                const question = authoring.editableQuestions.find(
                  (item) => item.id === questionId,
                );
                if (question) authoring.handleToggleExpandQuestion(question);
              }}
              editor={
                openQuestion ? (
                  <>
                    <QuestionEditor
                      authoring={authoring}
                      question={openQuestion}
                      embedded
                    />
                    <div className="flex justify-end px-4 pb-4 sm:px-5">
                      <Button
                        variant="danger"
                        disabled={authoring.deleteQuestion.isPending}
                        onClick={() => authoring.removeQuestion(openQuestion)}
                        className="h-8.5 px-3 text-[0.8125rem]"
                      >
                        <Trash size={14} weight="bold" />
                        Delete question
                      </Button>
                    </div>
                  </>
                ) : null
              }
            />
            {authoring.editableQuestions.length ? null : (
              <div className="grid gap-1 rounded-xl bg-(--track) p-7">
                <strong className="text-[0.94rem] text-(--text)">
                  No questions yet
                </strong>
                <span className="text-[0.84rem] text-(--muted)">
                  Pick a type under Add question.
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
            <QuizDetailsFold>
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
          </>
        ) : null}
        <QuizAlerts authoring={authoring} />
      </div>

      {authoring.settingsContainer
        ? createPortal(
            <QuizSettingsBody
              visibility={visibility}
              freePreview={freePreview}
              rules={rules}
              rulesStatus={
                authoring.quizId && onLesson ? (
                  <AutoSaveIndicator status={authoring.assignmentSaveStatus} />
                ) : null
              }
              usedIn={authoring.usedIn}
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
