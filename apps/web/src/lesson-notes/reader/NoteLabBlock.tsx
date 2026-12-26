import { lazy, Suspense, useState } from "react";
import { Link, useLocation } from "react-router";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import type { CodingExerciseKind, CodingLesson } from "@veolms/contracts";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { practicePath } from "../../coding-practice/lab/practicePaths";
import { CODE_TONES, FOCUS_RING } from "../../coding-practice/shared/ui";
import { getApiError } from "../../lib/api-error";
import { useCurrentUser } from "../../services/auth";
import { useCodingPractice } from "../../services/coding-practice";
import { STAGE_TONES } from "../../quizzes/attempt/QuizStage";
import { useNearViewport } from "./useNearViewport";
import { Button } from "../../components/Button";

// The editor, runner and result views load only when a lab opens inline.
const NoteLabPanel = lazy(() =>
  import("./NoteLabPanel").then((module) => ({ default: module.NoteLabPanel })),
);

interface NoteLabBlockProps {
  courseId: string;
  courseSlug: string | undefined;
  lessonId: string;
  assignmentId: string;
}

const KIND_LABEL: Record<CodingExerciseKind, string> = {
  function: "Function",
  node: "Node.js",
  web: "Web page",
  react: "React",
};

/**
 * Only a one-file function or Node lab fits inside a note. A timed lab runs
 * a countdown that has no time-up state here, so it opens on its own page.
 */
function fitsInNote(lesson: CodingLesson) {
  const { kind, starterFiles, settings } = lesson.exercise;
  return (
    settings.mode !== "machine_coding" &&
    (kind === "function" || kind === "node") &&
    starterFiles.filter((file) => !file.readOnly).length === 1
  );
}

const CARD =
  "my-3 rounded-2xl bg-(--card-surface-raised,var(--surface-strong)) ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)] ring-inset";

const LINK_BUTTON = `inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-(--accent) px-4 text-sm font-semibold text-(--on-accent) hover:bg-(--accent-hover) ${FOCUS_RING}`;

function ClosedLine({
  title,
  meta,
  onOpen,
}: {
  title: string;
  meta: string | null;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-2xl px-4 py-3.5 text-left hover:bg-(--hover) ${FOCUS_RING}`}
    >
      <CaretRight
        size={14}
        weight="bold"
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      <span className="min-w-0 flex-1 text-[0.9375rem] font-semibold text-(--text)">
        {title}
      </span>
      <span className="shrink-0 text-[0.8125rem] text-(--text-secondary)">
        {meta}
      </span>
    </button>
  );
}

/**
 * A practice lab in a lesson note. It starts as one closed line. The lab's
 * title, kind and time are fetched once the block is on or near the screen
 * (inside a closed toggle it never is, so nothing is fetched there). The
 * editor and runner load only after the learner opens a lab that fits.
 */
export function NoteLabBlock({ courseSlug, assignmentId }: NoteLabBlockProps) {
  const { ref, near } = useNearViewport();
  const [opened, setOpened] = useState(false);
  const location = useLocation();
  // This device keeps the learner's code under their account, so none is
  // asked for before the account is known.
  const account = useCurrentUser();
  const practice = useCodingPractice(
    near && account.data ? assignmentId : null,
  );
  const lesson = practice.data;
  const fullLabState = {
    practiceFrom: `${location.pathname}${location.search}${location.hash}`,
  };
  const fullLabPath = practicePath(courseSlug, assignmentId);

  const exercise = lesson?.exercise;
  const meta = exercise
    ? `${KIND_LABEL[exercise.kind]}${
        exercise.estimatedMinutes
          ? ` · about ${exercise.estimatedMinutes} min`
          : ""
      }`
    : null;

  // The lab is gone or no longer on this lesson: the reader hides the block.
  if (practice.error && getApiError(practice.error).status === 404) {
    return null;
  }

  let body;
  // A failed re-read keeps the lab that is open.
  if ((practice.error && !lesson) || (account.isError && !account.data)) {
    // A challenge's lab may ask for something first; its own page does that.
    const heldBack = courseSlug && getApiError(practice.error).status === 409;
    body = (
      <div className="flex flex-wrap items-center gap-3 p-4">
        <p className="m-0 min-w-0 flex-1 text-sm text-(--text-secondary)">
          This lab could not be opened here.
        </p>
        {heldBack ? (
          <Link to={fullLabPath} state={fullLabState} className={LINK_BUTTON}>
            Open lab
          </Link>
        ) : (
          <Button
            variant="quiet"
            disabled={practice.isFetching || account.isFetching}
            onClick={() => void (account.data ? practice : account).refetch()}
          >
            Try again
          </Button>
        )}
      </div>
    );
  } else if (account.data === null) {
    // A guest, or their session ended while the lab was here: their code is
    // kept.
    body = (
      <p className="p-4 text-sm text-(--text-secondary)">
        Sign in to open this lab.
      </p>
    );
  } else if (!lesson || !exercise || !account.data) {
    body = (
      <ClosedLine
        title="Coding lab"
        meta="Try it here"
        onOpen={() => setOpened(true)}
      />
    );
  } else if (!fitsInNote(lesson)) {
    body = (
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-[0.9375rem] font-semibold text-(--text)">
            {exercise.title}
          </p>
          <p className="mt-0.5 text-[0.8125rem] text-(--text-secondary)">
            {meta}
          </p>
        </div>
        {courseSlug ? (
          <Link to={fullLabPath} state={fullLabState} className={LINK_BUTTON}>
            Open lab
          </Link>
        ) : null}
      </div>
    );
  } else if (!opened) {
    body = (
      <ClosedLine
        title={exercise.title}
        meta={meta}
        onOpen={() => setOpened(true)}
      />
    );
  } else {
    body = (
      <Suspense
        fallback={
          <div
            role="status"
            className="flex items-center gap-2.5 px-4 py-3.5 text-sm text-(--text-secondary)"
          >
            <LoadingSpinnerIcon size={16} />
            Opening the editor
          </div>
        }
      >
        <NoteLabPanel
          // A new version of the exercise, or another account, starts afresh.
          key={`${account.data.id}:${lesson.assignment.id}:${lesson.exercise.versionId}`}
          lesson={lesson}
          fullLabPath={courseSlug ? fullLabPath : undefined}
          fullLabState={fullLabState}
        />
      </Suspense>
    );
  }

  return (
    <div ref={ref}>
      <section
        aria-label={lesson ? `Lab: ${lesson.exercise.title}` : "Coding lab"}
        className={`${CARD} ${STAGE_TONES} ${CODE_TONES}`}
      >
        {body}
      </section>
    </div>
  );
}
