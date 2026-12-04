import { useState, type ReactNode } from "react";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CodeIcon as CodeGlyph } from "@phosphor-icons/react/Code";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import type { CourseCodingExercise } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { Switch } from "../../home-page-settings/homePageSettingsControls";
import { getApiError } from "../../lib/api-error";
import { useAiAvailability } from "../../services/ai";
import {
  useCodingExercise,
  useCourseCodingExercises,
  useUpdateCodingAssignmentPlacement,
} from "../../services/coding-practice";
import {
  CODE_TONES,
  DifficultyLabel,
  FOCUS_RING,
  KIND_SHORT,
} from "../shared/ui";
import { AiQuestionForm } from "./AiQuestionForm";
import { ExerciseWorkbench } from "./ExerciseWorkbench";
import { NewQuestionForm } from "./NewQuestionForm";

export interface LessonPracticePanelProps {
  courseId: string;
  lessonId: string;
  lessonTitle: string;
  /** May create and edit (coding.manage); otherwise read only. */
  canManage: boolean;
  /**
   * "card": the curriculum's lesson card (list, then one question).
   * "page": the Edit lesson page (list on the left, editor on the right).
   */
  layout?: "card" | "page";
}

function StatusPill({ exercise }: { exercise: CourseCodingExercise }) {
  const live = exercise.latestPublishedVersion !== null;
  const tone = live
    ? "bg-[color-mix(in_srgb,var(--code-pass)_14%,transparent)] text-(--code-pass)"
    : "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text-secondary)";
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center rounded-full px-2 text-xs font-semibold ${tone}`}
    >
      {!live
        ? "Draft"
        : exercise.hasUnpublishedChanges
          ? "Live · edits not published"
          : "Live"}
    </span>
  );
}

/** This lesson's assignment of an exercise (one row; a list for older data). */
function lectureOf(exercise: CourseCodingExercise, lessonId: string) {
  return exercise.lectures.find((lecture) => lecture.lessonId === lessonId);
}

/** Where a lab lives: "Only in notes" when learners find it only in a note. */
function NoteOnlyMarker({
  lecture,
}: {
  lecture: CourseCodingExercise["lectures"][number] | undefined;
}) {
  if (!lecture?.noteOnly) return null;
  return (
    <span className="text-xs text-(--muted)">
      {lecture.linkedFromNote
        ? "Only in notes"
        : "Only in notes · not in any note yet"}
    </span>
  );
}

const SUBMITTED_LAB_STAYS =
  "Learners have already submitted this lab, so it stays in the lesson's lab list. To have a lab only in the notes, make a new one from the note.";

/**
 * "Show in the lesson's lab list": a note-only lab becomes a normal one
 * (never required), or a normal lab nobody has submitted goes back to the
 * notes only.
 */
function LabPlacementSwitch({
  assignmentId,
  noteOnly,
}: {
  assignmentId: string;
  noteOnly: boolean;
}) {
  const placement = useUpdateCodingAssignmentPlacement();
  const [problem, setProblem] = useState<string | null>(null);
  // The value just chosen shows at once; a refusal puts the old one back.
  const [chosen, setChosen] = useState<boolean | null>(null);
  if (chosen !== null && chosen === noteOnly && !placement.isPending) {
    setChosen(null);
  }
  const shownNoteOnly = chosen ?? noteOnly;
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-4 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] px-4 py-3">
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-(--text)">
            Show in the lesson&apos;s lab list
          </span>
          <span className="block text-xs text-(--muted)">
            {placement.isPending
              ? "Saving…"
              : shownNoteOnly
                ? "Off: learners find it only in the notes, and it never counts toward the course."
                : "On: learners also find it in the lesson's labs."}
          </span>
        </span>
        <Switch
          checked={!shownNoteOnly}
          label="Show in the lesson's lab list"
          onChange={(show) => {
            if (placement.isPending) return;
            setProblem(null);
            setChosen(!show);
            placement.mutate(
              { assignmentId, payload: { noteOnly: !show } },
              {
                onError: (error) => {
                  setChosen(null);
                  const apiError = getApiError(error);
                  setProblem(
                    apiError.code === "NOTE_ONLY_HAS_SUBMISSIONS"
                      ? SUBMITTED_LAB_STAYS
                      : apiError.message,
                  );
                },
              },
            );
          }}
        />
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-(--code-fail)">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

export function QuestionEditor({
  exerciseId,
  canManage,
  fromAi,
  showBack = true,
  onBack,
  placement,
}: {
  exerciseId: string;
  canManage: boolean;
  /** AI just wrote it: check its tests at once. */
  fromAi: boolean;
  /** The card's way back to the list (the page shows the list beside). */
  showBack?: boolean;
  onBack: () => void;
  /** Where learners find it (the lesson's lab list or only the notes). */
  placement?: ReactNode;
}) {
  const exercise = useCodingExercise(exerciseId);
  // AI replaced the draft: the editor starts again from the new content
  // (and checks it), not from what it had loaded.
  const [generation, setGeneration] = useState(0);
  return (
    <div className="grid gap-4">
      <div hidden={!showBack}>
        <Button
          variant="quiet"
          elevation="flat"
          className="-ml-2 h-9 px-2.5"
          onClick={onBack}
        >
          <ArrowLeft size={16} weight="bold" aria-hidden="true" />
          This lecture&apos;s questions
        </Button>
      </div>
      {placement}
      {exercise.isLoading ? (
        <span
          className="text-(--muted)"
          role="status"
          aria-label="Loading the question"
        >
          <LoadingSpinnerIcon size={22} />
        </span>
      ) : exercise.error || !exercise.data ? (
        <p role="alert" className="text-sm text-(--code-fail)">
          {exercise.error
            ? getApiError(exercise.error).message
            : "The question could not be found."}
        </p>
      ) : (
        <ExerciseWorkbench
          key={`${exercise.data.id}:${generation}`}
          exercise={exercise.data}
          embedded
          autoCheck={fromAi || generation > 0}
          onAiReplaced={() => setGeneration((value) => value + 1)}
          onDeleted={canManage ? onBack : undefined}
        />
      )}
    </div>
  );
}

/**
 * A lecture's Practice tab in the course editor, next to its Quiz: the
 * coding questions on this lecture. A question created here belongs to the
 * lecture; learners see it in the lessons list once it is published.
 */
export function LessonPracticePanel({
  courseId,
  lessonId,
  lessonTitle,
  canManage,
  layout = "card",
}: LessonPracticePanelProps) {
  const exercises = useCourseCodingExercises(courseId);
  const ai = useAiAvailability({ enabled: canManage });
  const [creating, setCreating] = useState<"blank" | "ai" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fromAi, setFromAi] = useState(false);
  const list = (exercises.data ?? []).filter((exercise) =>
    exercise.lectures.some((lecture) => lecture.lessonId === lessonId),
  );
  const isPage = layout === "page";

  const editingLecture = (() => {
    const editing = list.find((exercise) => exercise.id === editingId);
    return editing ? lectureOf(editing, lessonId) : undefined;
  })();
  const editor = editingId ? (
    <QuestionEditor
      key={editingId}
      exerciseId={editingId}
      canManage={canManage}
      fromAi={fromAi}
      showBack={!isPage}
      onBack={() => {
        setEditingId(null);
        setFromAi(false);
      }}
      placement={
        canManage && editingLecture ? (
          <LabPlacementSwitch
            assignmentId={editingLecture.assignmentId}
            noteOnly={editingLecture.noteOnly}
          />
        ) : null
      }
    />
  ) : null;

  if (editingId && !isPage) return <div className={CODE_TONES}>{editor}</div>;

  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--accent-ink,var(--accent))">
        <CodeGlyph size={17} weight="bold" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-(--text)">
          Coding practice
          {list.length ? (
            <span className="ml-1.5 text-xs font-normal text-(--muted)">
              {list.length}
            </span>
          ) : null}
        </p>
        <p className="text-xs text-(--muted)">
          Learners open these from this lecture and solve them in the browser.
        </p>
      </div>
      {canManage && !creating ? (
        <div className="flex flex-wrap items-center gap-2">
          {ai.data?.available ? (
            <Button className="h-9 px-3.5" onClick={() => setCreating("ai")}>
              <Sparkle size={15} weight="fill" aria-hidden="true" />
              Create with AI
            </Button>
          ) : null}
          <Button
            className="h-9 px-3.5"
            variant={ai.data?.available ? "quiet" : "primary"}
            elevation={ai.data?.available ? "flat" : "raised"}
            onClick={() => setCreating("blank")}
          >
            <Plus size={15} weight="bold" aria-hidden="true" />
            {isPage ? "Add lab" : "Add question"}
          </Button>
        </div>
      ) : null}
    </div>
  );

  const forms = (
    <>
      {creating === "blank" ? (
        <NewQuestionForm
          courseId={courseId}
          lessonId={lessonId}
          noun={isPage ? "lab" : "question"}
          onCreated={(id) => {
            setCreating(null);
            setEditingId(id);
          }}
          onCancel={() => setCreating(null)}
        />
      ) : null}
      {creating === "ai" ? (
        <AiQuestionForm
          courseId={courseId}
          lessonId={lessonId}
          lessonTitle={lessonTitle}
          onCreated={(id) => {
            setCreating(null);
            setFromAi(true);
            setEditingId(id);
          }}
          onCancel={() => setCreating(null)}
        />
      ) : null}
    </>
  );

  const questions = exercises.isLoading ? (
    <span
      className="text-(--muted)"
      role="status"
      aria-label={isPage ? "Loading labs" : "Loading practice questions"}
    >
      <LoadingSpinnerIcon size={22} />
    </span>
  ) : exercises.error ? (
    <p role="alert" className="text-sm text-(--code-fail)">
      {getApiError(exercises.error).message}
    </p>
  ) : list.length === 0 && !creating ? (
    <p className="rounded-xl bg-[color-mix(in_srgb,var(--text)_3.5%,transparent)] px-4 py-6 text-center text-sm text-(--muted)">
      {isPage
        ? canManage
          ? "No labs yet. Make one here or from a note."
          : "No labs yet."
        : "No practice questions on this lecture yet."}
    </p>
  ) : (
    <ul className="grid gap-1.5">
      {list.map((exercise) => {
        const selected = isPage && exercise.id === editingId;
        return (
          <li key={exercise.id}>
            <button
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => {
                // On the page the editor sits beside the list: picking a
                // question leaves a form being filled in.
                if (isPage) {
                  setCreating(null);
                  setFromAi(false);
                }
                setEditingId(exercise.id);
              }}
              className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors ${
                selected
                  ? "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]"
                  : "bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_7%,transparent)]"
              } ${FOCUS_RING}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm! font-bold! break-words text-(--text)">
                  {exercise.title}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-(--muted)">
                  <span>{KIND_SHORT[exercise.kind]}</span>
                  <DifficultyLabel difficulty={exercise.difficulty} />
                  <NoteOnlyMarker lecture={lectureOf(exercise, lessonId)} />
                </span>
              </span>
              <StatusPill exercise={exercise} />
              <CaretRight
                size={15}
                weight="bold"
                className="shrink-0 text-(--muted)"
                aria-hidden="true"
              />
            </button>
          </li>
        );
      })}
    </ul>
  );

  if (!isPage)
    return (
      <section
        aria-label={`Practice for ${lessonTitle}`}
        className={`grid gap-3 ${CODE_TONES}`}
      >
        {header}
        {forms}
        {questions}
      </section>
    );

  // The Edit lesson page: the lecture's questions on the left, the chosen
  // one's editor (or a new question's form) on the right.
  return (
    <div
      className={`grid items-start gap-6 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)] ${CODE_TONES}`}
    >
      <section
        aria-label={`Practice for ${lessonTitle}`}
        className="grid gap-3"
      >
        {header}
        {questions}
      </section>
      <div className="grid min-w-0 gap-4">
        {creating ? (
          forms
        ) : editor ? (
          editor
        ) : (
          <p className="rounded-xl bg-[color-mix(in_srgb,var(--text)_3.5%,transparent)] px-4 py-10 text-center text-sm text-(--muted)">
            {list.length
              ? "Choose a lab to edit it here."
              : canManage
                ? "Add a lab to write it here."
                : "This lesson has no labs yet."}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * One lab's editor in the notes' builder panel. "Edit lab here" knows only
 * the lab block's assignment: its exercise is found in the course's list.
 */
export function NoteLabEditor({
  courseId,
  assignmentId,
  exerciseId,
  canManage,
  onDeleted,
}: {
  courseId: string;
  assignmentId: string;
  exerciseId?: string;
  canManage: boolean;
  onDeleted: () => void;
}) {
  const exercises = useCourseCodingExercises(courseId);
  const found =
    exerciseId ??
    exercises.data?.find((exercise) =>
      exercise.lectures.some(
        (lecture) => lecture.assignmentId === assignmentId,
      ),
    )?.id;
  if (found) {
    return (
      <div className={CODE_TONES}>
        <QuestionEditor
          exerciseId={found}
          canManage={canManage}
          fromAi={false}
          showBack={false}
          onBack={onDeleted}
        />
      </div>
    );
  }
  if (exercises.isLoading) {
    return (
      <span
        className="text-(--muted)"
        role="status"
        aria-label="Loading the lab"
      >
        <LoadingSpinnerIcon size={22} />
      </span>
    );
  }
  return (
    <p role="alert" className="text-sm text-(--code-fail)">
      {exercises.error
        ? getApiError(exercises.error).message
        : "This lab is not in this course any more. Close this and pick another lab for the block."}
    </p>
  );
}

export default LessonPracticePanel;
