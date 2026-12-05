import type { CourseCodingExercise } from "@veolms/contracts";
import { StatusWord } from "../../components/lesson-editor/chips";
import { InnerListItem } from "../../components/lesson-editor/InnerListItem";
import { KIND_SHORT } from "../shared/ui";
import type { ExerciseWorkbenchProps } from "./ExerciseWorkbench";

// The Practice part of the Edit lesson page: a lab's row in the lab list
// and the chosen lab's heading, with the editor's status words.

const DIFFICULTY_NAMES = { easy: "Easy", medium: "Medium", hard: "Hard" };

/** Each level's word colour in a lab row (the word only, no pill). */
const DIFFICULTY_WORDS = {
  easy: "text-(--status-live)",
  medium: "text-(--status-changes)",
  hard: "text-(--danger)",
} as const;

/** The page's status of a lab, for its row's dot. */
function labStatus(exercise: CourseCodingExercise): {
  tone: "live" | "draft" | "changes";
  label: string;
} {
  if (exercise.latestPublishedVersion === null)
    return { tone: "draft", label: "Draft" };
  // Learners already have a live lab with edits: it still says Live.
  return exercise.hasUnpublishedChanges
    ? { tone: "changes", label: "Live, unpublished changes" }
    : { tone: "live", label: "Live" };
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

/** One lab in the page's lab list: number, title, status, kind and level. */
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
      line={
        <>
          {KIND_SHORT[exercise.kind]} ·{" "}
          <span
            className={`font-bold ${DIFFICULTY_WORDS[exercise.difficulty]}`}
          >
            {DIFFICULTY_NAMES[exercise.difficulty]}
          </span>
          {lecture?.noteOnly ? (
            <>
              {" · "}
              <span className="text-(--status-changes)">
                {lecture.linkedFromNote
                  ? "Only in notes"
                  : "Only in notes, not in any note yet"}
              </span>
            </>
          ) : null}
        </>
      }
      status={labStatus(exercise)}
      selected={selected}
      onSelect={onSelect}
    />
  );
}
