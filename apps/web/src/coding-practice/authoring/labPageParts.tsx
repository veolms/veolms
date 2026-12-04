import { NotepadIcon as Notepad } from "@phosphor-icons/react/Notepad";
import type { CourseCodingExercise } from "@veolms/contracts";
import { SolidPill, StatusWord } from "../../components/lesson-editor/chips";
import { InnerListItem } from "../../components/lesson-editor/InnerListItem";
import { KIND_SHORT } from "../shared/ui";
import type { ExerciseWorkbenchProps } from "./ExerciseWorkbench";

// The Practice part of the Edit lesson page: a lab's row in the lab list
// and the chosen lab's heading, with the editor's status words and pills.

const DIFFICULTY_NAMES = { easy: "Easy", medium: "Medium", hard: "Hard" };

/** The page's status of a lab: a dot and a word. */
function LabStatus({ exercise }: { exercise: CourseCodingExercise }) {
  if (exercise.latestPublishedVersion === null)
    return <StatusWord tone="draft">Draft</StatusWord>;
  // Learners already have a live lab with edits: it still says Live.
  return exercise.hasUnpublishedChanges ? (
    <>
      <StatusWord tone="changes">Live</StatusWord>
      <span>Unpublished changes</span>
    </>
  ) : (
    <StatusWord tone="live">Live</StatusWord>
  );
}

/** The page's "Only in notes", with the notes' icon. */
function OnlyInNotes({
  lecture,
}: {
  lecture: CourseCodingExercise["lectures"][number] | undefined;
}) {
  if (!lecture?.noteOnly) return null;
  return (
    <span className="inline-flex items-center gap-1.25 text-xs font-semibold text-(--muted)">
      <Notepad
        size={13}
        weight="bold"
        aria-hidden="true"
        className="shrink-0 text-(--status-changes)"
      />
      {lecture.linkedFromNote
        ? "Only in notes"
        : "Only in notes, not in any note yet"}
    </span>
  );
}

/** The chosen lab's heading on the page: its title, then its facts. */
export const renderLabHeading: NonNullable<
  ExerciseWorkbenchProps["renderHeading"]
> = ({ titleId, title, facts }) => (
  <>
    <h3
      id={titleId}
      className="m-0 text-[1.375rem] leading-snug font-bold break-words text-(--text)"
    >
      {title}
    </h3>
    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8125rem] text-(--muted)">
      {facts.state === "live" ? (
        <>
          <StatusWord tone="live">Live</StatusWord>
          <span>Version {facts.versionNumber}</span>
        </>
      ) : facts.liveVersionNumber !== null ? (
        <>
          <StatusWord tone="changes">Live</StatusWord>
          <span>Version {facts.liveVersionNumber}</span>
          <span>Unpublished changes</span>
        </>
      ) : (
        <StatusWord tone="draft">Draft</StatusWord>
      )}
      <span>{facts.kind}</span>
      <span>{facts.language}</span>
    </div>
  </>
);

/** One lab in the page's lab list: number, title, kind, level, status. */
export function LabListItem({
  number,
  exercise,
  lecture,
  selected,
  onSelect,
}: {
  number: number;
  exercise: CourseCodingExercise;
  /** This lesson's assignment of the lab. */
  lecture: CourseCodingExercise["lectures"][number] | undefined;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <InnerListItem
      number={number}
      title={exercise.title}
      facts={
        <>
          <span>{KIND_SHORT[exercise.kind]}</span>
          <SolidPill tone={exercise.difficulty}>
            {DIFFICULTY_NAMES[exercise.difficulty]}
          </SolidPill>
          <LabStatus exercise={exercise} />
        </>
      }
      footnote={<OnlyInNotes lecture={lecture} />}
      selected={selected}
      onSelect={onSelect}
    />
  );
}
