import { useEffect, useState, type ReactNode } from "react";
import { useEditorDrafts, useKeptRecords } from "../../editing/drafts";
import { usePageSave } from "../../editing/save";
import { ListDashesIcon as ListDashes } from "@phosphor-icons/react/ListDashes";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import type { CourseCodingExercise } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { InnerList } from "../../components/lesson-editor/InnerList";
import { useEditorPhone } from "../../components/lesson-editor/useEditorPhone";
import { STRIP_HIDDEN } from "../../components/lesson-editor/InnerListItem";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import type { ListState } from "../../components/lesson-editor/useStoredLayoutState";
import { Switch } from "../../home-page-settings/homePageSettingsControls";
import { getApiError } from "../../lib/api-error";
import { useAiAvailability } from "../../services/ai";
import {
  useCodingExercise,
  useCourseCodingExercises,
  useUpdateCodingAssignmentPlacement,
} from "../../services/coding-practice";
import { CODE_TONES } from "../shared/ui";
import { AiQuestionForm } from "./AiQuestionForm";
import {
  ExerciseWorkbench,
  type ExerciseWorkbenchProps,
} from "./ExerciseWorkbench";
import { LabListItem, renderLabHeading } from "./labPageParts";
import { NewQuestionForm } from "./NewQuestionForm";

export interface LessonPracticePanelProps {
  courseId: string;
  lessonId: string;
  lessonTitle: string;
  /** May create and edit (coding.manage); otherwise read only. */
  canManage: boolean;
  /** The part header above the list and the lab. */
  header?: ReactNode;
  /** The lab list's id (the header's "Lab list" opens it). */
  listId?: string;
  /** The lab list open, a strip, or closed (remembered). */
  listState?: ListState;
  onListStateChange?: (next: ListState) => void;
}

/** This lesson's assignment of an exercise (one row; a list for older data). */
function lectureOf(exercise: CourseCodingExercise, lessonId: string) {
  return exercise.lectures.find((lecture) => lecture.lessonId === lessonId);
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
      <div className="le-card flex items-center gap-3.25 rounded-xl bg-(--surface) px-3.5 py-2.75">
        <IconTile colour="green" icon={ListDashes} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block text-[0.84375rem] font-semibold text-(--text)">
            Show in the lesson&apos;s lab list
          </span>
          <span className="mt-px block text-xs text-(--le-text-3)">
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
  onBack,
  placement,
  renderHeading,
}: {
  exerciseId: string;
  canManage: boolean;
  /** AI just wrote it: check its tests at once. */
  fromAi: boolean;
  /** After the question was deleted. */
  onBack: () => void;
  /** Where learners find it (the lesson's lab list or only the notes). */
  placement?: ReactNode;
  /**
   * The page's lab heading. With it, the placement row sits under the
   * heading (the workbench's banner) instead of above it.
   */
  renderHeading?: ExerciseWorkbenchProps["renderHeading"];
}) {
  const exercise = useCodingExercise(exerciseId);
  // The lab went away while it was open (Undo of its creation): the next lab
  // or the empty list is shown, not an error. Only an answer that came after
  // this editor opened counts: a lab brought back (Redo) still holds its old
  // 404 while it is fetched again.
  const [openedAt] = useState(() => Date.now());
  const goneStatus =
    exercise.isError &&
    exercise.errorUpdatedAt >= openedAt &&
    getApiError(exercise.error).status === 404;
  useEffect(() => {
    if (goneStatus) onBack();
  }, [goneStatus, onBack]);
  // AI replaced the draft: the editor starts again from the new content
  // (and checks it), not from what it had loaded.
  const [generation, setGeneration] = useState(0);
  return (
    <div className="grid gap-4">
      {renderHeading ? null : placement}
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
          renderHeading={renderHeading}
          banner={renderHeading ? placement : undefined}
          autoCheck={fromAi || generation > 0}
          onAiReplaced={() => setGeneration((value) => value + 1)}
          onDeleted={canManage ? onBack : undefined}
        />
      )}
    </div>
  );
}

/**
 * A lecture's coding questions: the Edit lesson page's Practice part, its
 * labs in a list beside the chosen one. A question created here belongs to
 * the lecture; learners see it in the lessons list once it is published.
 */
export function LessonPracticePanel({
  courseId,
  lessonId,
  lessonTitle,
  canManage,
  header: partHeader,
  listId,
  listState,
  onListStateChange,
}: LessonPracticePanelProps) {
  const exercises = useCourseCodingExercises(courseId);
  const ai = useAiAvailability({ enabled: canManage });
  const [creating, setCreating] = useState<"blank" | "ai" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fromAi, setFromAi] = useState(false);
  const phone = useEditorPhone();
  // Without a remembered state from the page, the list keeps its own.
  const [ownListState, setOwnListState] = useState<ListState>("open");
  const list = (exercises.data ?? []).filter((exercise) =>
    exercise.lectures.some((lecture) => lecture.lessonId === lessonId),
  );

  // A lab waiting to be deleted is left out, whatever a refetch brings.
  const { queuedDeletes } = usePageSave();
  // With labs and none chosen or being made, a lab with unsaved work kept
  // on this computer opens by itself, else the first.
  const keptLabRecords = useKeptRecords("lab:");
  const keptLabIds = keptLabRecords.map(
    (record) => record.path.slice("lab:".length).split(".")[0],
  );
  // Kept work of a lab no longer on the lesson: the "was deleted" line.
  const setAside = useEditorDrafts()?.setAside;
  useEffect(() => {
    if (!exercises.data || !setAside) return;
    const known = new Set(list.map((exercise) => exercise.id));
    setAside(
      keptLabRecords.filter(
        (record) => !known.has(record.path.slice("lab:".length).split(".")[0]!),
      ),
    );
  }, [exercises.data, keptLabRecords, list, setAside]);
  const openable = list.filter(
    (exercise) => !queuedDeletes.has(`lab:${exercise.id}`),
  );
  // Chosen for good: the record leaves the list once it is put back.
  const [keptOpen, setKeptOpen] = useState<string | null>(null);
  const keptLab = openable.find((exercise) => keptLabIds.includes(exercise.id));
  if (keptOpen === null && keptLab) setKeptOpen(keptLab.id);
  const openId =
    editingId ??
    (!creating
      ? ((openable.find((exercise) => exercise.id === keptOpen) ?? openable[0])
          ?.id ?? null)
      : null);
  const editingLecture = (() => {
    const editing = list.find((exercise) => exercise.id === openId);
    return editing ? lectureOf(editing, lessonId) : undefined;
  })();
  const editor = openId ? (
    <QuestionEditor
      key={openId}
      exerciseId={openId}
      canManage={canManage}
      fromAi={fromAi}
      renderHeading={renderLabHeading}
      onBack={() => {
        // Called once the lab is deleted (again, by Redo): only that lab
        // closes, not one opened since.
        setEditingId((current) =>
          current === null || current === openId ? null : current,
        );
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

  const forms = (
    <>
      {creating === "blank" ? (
        <NewQuestionForm
          courseId={courseId}
          lessonId={lessonId}
          noun="lab"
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

  // The lesson's labs in the inner list, the chosen one's editor (or a new
  // lab's form) beside it.
  const shownListState = listState ?? ownListState;
  const setListState = onListStateChange ?? setOwnListState;
  // On a phone the list leaves no room for the lab or form it opens.
  const makeRoom = () => {
    if (phone) setListState("closed");
  };

  const newLab = canManage ? (
    <div className="grid gap-1.5">
      <Button
        variant="helper"
        elevation="flat"
        aria-label="New lab"
        title="New lab"
        disabled={creating === "blank"}
        onClick={() => {
          setCreating("blank");
          makeRoom();
        }}
        className="h-9 w-full overflow-hidden whitespace-nowrap [:where([data-list-state=strip])_&]:w-9 [:where([data-list-state=strip])_&]:justify-start [:where([data-list-state=strip])_&]:px-2.25"
      >
        <Plus size={18} weight="bold" aria-hidden="true" className="shrink-0" />
        <span className={STRIP_HIDDEN}>New lab</span>
      </Button>
      {ai.data?.available ? (
        <Button
          variant="quiet"
          elevation="flat"
          disabled={creating === "ai"}
          onClick={() => {
            setCreating("ai");
            makeRoom();
          }}
          className="h-9 w-full overflow-hidden whitespace-nowrap [:where([data-list-state=strip])_&]:hidden"
        >
          <Sparkle
            size={16}
            weight="fill"
            aria-hidden="true"
            className="shrink-0"
          />
          Create with AI
        </Button>
      ) : null}
    </div>
  ) : null;

  const labs = exercises.isLoading ? (
    <span
      className="px-1 text-(--muted)"
      role="status"
      aria-label="Loading labs"
    >
      <LoadingSpinnerIcon size={22} />
    </span>
  ) : exercises.error ? (
    <p
      role="alert"
      className={`m-0 text-sm text-(--code-fail) ${STRIP_HIDDEN}`}
    >
      {getApiError(exercises.error).message}
    </p>
  ) : openable.length === 0 ? (
    <p
      className={`m-0 px-1 text-xs leading-snug text-(--muted) ${STRIP_HIDDEN}`}
    >
      {canManage
        ? "No labs yet. Make one here or from a note."
        : "No labs yet."}
    </p>
  ) : (
    <div className="grid gap-1">
      {openable.map((exercise, index) => (
        <LabListItem
          key={exercise.id}
          number={index + 1}
          exercise={exercise}
          lecture={lectureOf(exercise, lessonId)}
          selected={exercise.id === openId && !creating}
          onSelect={() => {
            // The editor sits beside the list: picking a lab leaves a form
            // being filled in.
            setCreating(null);
            setFromAi(false);
            setEditingId(exercise.id);
            makeRoom();
          }}
        />
      ))}
    </div>
  );

  return (
    <PartFrame
      header={partHeader}
      list={{
        state: shownListState,
        node: (
          <InnerList
            id={listId}
            title="Labs in this lesson"
            state={shownListState}
            onStateChange={setListState}
            newAction={newLab}
          >
            {labs}
          </InnerList>
        ),
      }}
    >
      <div className={`grid gap-4 px-5 py-5 xl:px-7 ${CODE_TONES}`}>
        {creating ? (
          <div className="grid max-w-240 gap-4">{forms}</div>
        ) : editor ? (
          editor
        ) : (
          // Only when the lesson has no labs: with labs, the first opens.
          <div className="grid max-w-230 gap-1 rounded-xl bg-(--track) p-7">
            <strong className="text-[0.94rem] text-(--text)">
              {canManage ? "No labs yet" : "This lesson has no labs yet"}
            </strong>
            <span className="text-[0.84rem] text-(--muted)">
              {canManage
                ? "Make one with New lab, or from a note."
                : "Labs made for this lesson show here."}
            </span>
            {/* The list with this button starts closed on a phone. */}
            {phone && shownListState === "closed" ? (
              <div className="mt-3">{newLab}</div>
            ) : null}
          </div>
        )}
      </div>
    </PartFrame>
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
