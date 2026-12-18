import { useId, useState, type ReactNode, type RefObject } from "react";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { ListBulletsIcon as ListBullets } from "@phosphor-icons/react/ListBullets";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { StatusWord } from "../../../components/lesson-editor/chips";
import { InnerListItem } from "../../../components/lesson-editor/InnerListItem";
import { LESSON_EDITOR_HAIRLINE } from "../../../components/lesson-editor/partIdentity";
import { QuizAuthoringLoadingSkeleton } from "../../QuizAuthoringLoadingSkeleton";
import { QuizAiWriter } from "../../ai/QuizAiTools";
import { QuizDetailsFields } from "../../part/QuizDetailsFields";
import type { SheetQuestion } from "../../part/QuizReadingSheet";
import { NOTE_QUESTION_TYPES, inputClass } from "../quizAuthoringModel";
import type { EditableQuestion } from "../quizAuthoringModel";
import { QuizAlerts } from "../QuizAlerts";
import type { QuizAuthoring } from "../useQuizAuthoring";
import { PhoneSheet } from "./PhoneSheet";
import { QuestionPhoneEditor } from "./QuestionPhoneEditor";
import { QuizReadingSheet } from "../../part/QuizReadingSheet";
import { QuestionRows } from "./QuestionRows";
import { QuestionTypeSheet } from "./QuestionTypeSheet";

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * The Quiz part's inside on a phone (under 640px), as drawn: the title, one
 * status line, a "Quiz details" row, "Questions" as collapsed rows, one
 * "Add a question" button that opens a sheet, and a bar that stays in view
 * with the publish actions. A question opens full screen
 * (QuestionPhoneEditor). The laptop look is QuizPartLook's own.
 */
export function QuizPhoneLook({
  authoring,
  surfaceRef,
  ready,
  published,
  draftLabel,
  unpublishedChanges,
  totalPoints,
  saveStatus,
  detailsOpen,
  onToggleDetails,
  questions,
  jumpRows,
  onEdit,
  onJump,
  openQuestion,
  primaryAction,
  secondaryAction,
  overlays,
}: {
  authoring: QuizAuthoring;
  surfaceRef: RefObject<HTMLDivElement | null>;
  ready: boolean;
  published: boolean;
  draftLabel: string;
  unpublishedChanges: boolean;
  totalPoints: number;
  /** How the last save of the title and details went. */
  saveStatus: ReactNode;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  questions: SheetQuestion[];
  jumpRows: {
    id: string;
    title: string;
    status: { tone: "live" | "draft" | "changes"; label: string };
    line: string;
  }[];
  onEdit: (questionId: string) => void;
  /** Opens the question picked in "Jump to a question". */
  onJump: (questionId: string) => void;
  openQuestion: EditableQuestion | undefined;
  /** The main action ("Save as draft", "Publish changes", ...), or null. */
  primaryAction: ReactNode;
  /** The one beside it ("Publish" while a new quiz is a draft), or null. */
  secondaryAction: ReactNode;
  /** The settings drawn into their sheet, and the confirm dialogs. */
  overlays: ReactNode;
}) {
  const detailsId = useId();
  const [addOpen, setAddOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const total = authoring.editableQuestions.length;
  const openIndex = openQuestion
    ? authoring.editableQuestions.findIndex((q) => q.id === openQuestion.id)
    : -1;

  return (
    <div
      ref={surfaceRef}
      data-quiz-surface=""
      className="flex flex-1 flex-col text-(--text)"
    >
      <div className="grid flex-1 content-start gap-4 px-4 pt-4 pb-4">
        <label className="grid gap-1.5">
          <span className="text-sm font-semibold text-(--text-secondary)">
            Quiz title
          </span>
          <input
            value={authoring.quizTitle}
            data-edit-path={
              authoring.saveMode === "page" && authoring.quizId
                ? `quiz:${authoring.quizId}.title`
                : undefined
            }
            aria-label="Quiz title"
            placeholder={authoring.lessonTitle || "Untitled quiz"}
            readOnly={!authoring.editsDetails}
            spellCheck={false}
            onChange={(event) => {
              authoring.setQuizTitle(event.target.value);
              if (authoring.quizId)
                authoring.scheduleAutoSaveDetails(event.target.value);
            }}
            onBlur={() => {
              if (authoring.saveMode === "page") authoring.finishQuizTitle();
              else if (authoring.quizId) authoring.flushDetailsPersistence();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") authoring.escapeQuizTitle();
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            className={`${inputClass} h-12! w-full min-w-0 rounded-xl! px-4! text-base! font-semibold! read-only:cursor-default`}
          />
        </label>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] text-(--le-text-4)">
          {published ? (
            <StatusWord tone="live">Published</StatusWord>
          ) : (
            <StatusWord tone="draft">{draftLabel}</StatusWord>
          )}
          {unpublishedChanges ? (
            <StatusWord tone="changes">Unpublished changes</StatusWord>
          ) : null}
          <span>
            {count(total, "question", "questions")} ·{" "}
            {count(totalPoints, "point", "points")}
          </span>
          {saveStatus}
        </div>

        <div>
          <button
            type="button"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            onClick={onToggleDetails}
            className="flex h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-(--le-field-line) px-4 text-left text-base font-semibold text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none"
          >
            Quiz details
            <CaretRight
              size={18}
              weight="bold"
              aria-hidden="true"
              className={`transition-transform duration-200 motion-reduce:transition-none ${
                detailsOpen ? "rotate-90" : ""
              }`}
            />
          </button>
          {detailsOpen ? (
            <div
              id={detailsId}
              className="le-card mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] rounded-xl bg-(--le-card) p-3"
            >
              <QuizDetailsFields authoring={authoring} phone />
            </div>
          ) : null}
        </div>

        {authoring.quiz.isLoading &&
        !authoring.quiz.data &&
        !authoring.lastLoadedQuizIdRef.current ? (
          <QuizAuthoringLoadingSkeleton />
        ) : null}

        {ready ? (
          <>
            <div className="flex items-center justify-between gap-3 pt-2">
              <h3 className="m-0 text-base font-bold">Questions</h3>
              {total ? (
                <button
                  type="button"
                  aria-label="Jump to a question"
                  title="Jump to a question"
                  aria-haspopup="dialog"
                  onClick={() => setJumpOpen(true)}
                  className="inline-grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl bg-(--surface-strong) text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none"
                >
                  <ListBullets size={20} weight="bold" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {authoring.editsQuestions ? (
              <QuestionRows
                questions={questions}
                canEdit
                questionKey={authoring.questionStableKey}
                onEdit={onEdit}
              />
            ) : (
              // A reader who cannot edit sees every question open, with its
              // options and right answer, as on the laptop.
              <QuizReadingSheet
                questions={questions}
                editingId={null}
                canEdit={false}
                shuffled={false}
                questionKey={authoring.questionStableKey}
                onEdit={onEdit}
                onLeaveEdit={authoring.leaveQuestionEdit}
                editor={null}
              />
            )}

            {total ? null : (
              <div className="grid gap-1 rounded-xl bg-(--track) p-5">
                <strong className="text-[0.94rem] text-(--text)">
                  No questions yet
                </strong>
                <span className="text-[0.84rem] text-(--muted)">
                  Pick a type under Add a question.
                </span>
              </div>
            )}

            {authoring.editsQuestions ? (
              <>
                <button
                  type="button"
                  data-quiz-add-question=""
                  disabled={authoring.create.isPending}
                  onClick={() => setAddOpen(true)}
                  className="flex h-13 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-(--accent) text-base font-semibold text-(--accent) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"
                >
                  <Plus size={18} weight="bold" aria-hidden="true" />
                  Add a question
                </button>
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
              </>
            ) : null}
          </>
        ) : null}
        <QuizAlerts authoring={authoring} />
      </div>

      {primaryAction || secondaryAction ? (
        // Stays at the bottom of the work area while the page scrolls; the
        // app's bottom menu sits under it.
        <div
          className={`sticky bottom-0 z-10 flex shrink-0 items-center gap-3 border-t bg-(--main-surface) px-4 py-3 ${LESSON_EDITOR_HAIRLINE}`}
        >
          {primaryAction}
          {secondaryAction}
        </div>
      ) : null}

      <QuestionTypeSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Add a question"
        types={authoring.forNote ? NOTE_QUESTION_TYPES : undefined}
        disabled={authoring.create.isPending}
        onPick={authoring.handleAddNewQuestion}
      />
      <PhoneSheet
        open={jumpOpen}
        onOpenChange={setJumpOpen}
        title="Questions in this quiz"
      >
        {jumpRows.map((row, index) => (
          <InnerListItem
            key={row.id}
            number={index + 1}
            title={row.title}
            line={row.line}
            status={row.status}
            selected={row.id === authoring.editingQuestionId}
            onSelect={() => {
              setJumpOpen(false);
              onJump(row.id);
            }}
          />
        ))}
      </PhoneSheet>

      {openQuestion && openIndex >= 0 ? (
        <QuestionPhoneEditor
          authoring={authoring}
          question={openQuestion}
          number={openIndex + 1}
          total={total}
        />
      ) : null}
      {overlays}
    </div>
  );
}
