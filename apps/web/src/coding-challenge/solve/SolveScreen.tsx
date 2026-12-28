import type { CodingLesson } from "@veolms/contracts";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { TimerIcon as Timer } from "@phosphor-icons/react/Timer";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useLocation } from "react-router";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { ResultsPane } from "../../coding-practice/learner/ResultsPane";
import { ShortcutsBox } from "../../coding-practice/learner/ShortcutsPanel";
import {
  clock,
  type PracticeTimer,
} from "../../coding-practice/learner/usePracticeTimer";
import { useWorkspace } from "../../coding-practice/learner/useWorkspace";
import { Divider } from "../../coding-practice/learner/workspaceParts";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { cn } from "../../lib/utils";
import { DoItInEditorInstallLine } from "../../quizzes/attempt/DoItInEditorButton";
import {
  invalidateQuestionPosts,
  useQuickCheck,
} from "../../services/coding-challenge";
import { MinutesLeft } from "../shared/MinutesLeft";
import { CodeSide } from "./CodeSide";
import { IdeaClip } from "./IdeaClip";
import { ProblemSide } from "./ProblemSide";
import { ResultArea } from "./ResultArea";
import { SolvedBox } from "./SolvedBox";
import { SolveFrame } from "./SolveFrame";
import { SolveList } from "./SolveList";
import { SolveMenu } from "./SolveMenu";
import { useSolve, type SolveQuestion } from "./useSolve";

const VIEWS = [
  { id: "problem" as const, label: "Problem" },
  { id: "code" as const, label: "Code" },
  { id: "result" as const, label: "Result" },
];

/**
 * The challenge's solving screen: the problem on the left, the code on the
 * right, nothing else. What `CodingWorkspace` can do, it can do.
 */
export function SolveScreen({
  question,
  lesson,
  picked,
  onReload,
}: {
  question: SolveQuestion;
  lesson: CodingLesson;
  /** The pattern was just locked, which promised the editor. */
  picked: boolean;
  onReload: () => void;
}) {
  const queryClient = useQueryClient();
  const { pathname, search } = useLocation();
  const { exercise, state } = lesson;
  const { assignmentId, challenge } = question;
  // Solved: the code in others' posts is no longer covered.
  const onPassed = useCallback(
    () => void invalidateQuestionPosts(queryClient, assignmentId),
    [queryClient, assignmentId],
  );
  const work = useWorkspace({
    lesson,
    onPassed,
    screen: "challenge",
    firstPhoneView: picked ? "code" : "problem",
  });
  const { submitResult, running, ran, layout, max, keyboardOpen, draft } = work;
  // In a quick check only a pass made during it counts.
  const asked = useQuickCheck(question.slug, {
    enabled: Boolean(lesson.quickCheck),
  }).data?.running?.questions.find((one) => one.assignmentId === assignmentId);
  const solved =
    Boolean(submitResult?.passed) ||
    (lesson.quickCheck ? asked?.state === "passed" : state.passed);
  // Shown on coming back too, until something else is run.
  const won =
    solved &&
    !running &&
    ran !== "run" &&
    (ran === null || Boolean(submitResult?.passed));
  const solve = useSolve(question, lesson, solved);
  const [shortcuts, setShortcuts] = useState(false);

  // A submit pressed with the keyboard leads on to what it brought.
  const solvedRef = useRef<HTMLHeadingElement>(null);
  const wonBySubmit = won && ran === "submit";
  useEffect(() => {
    if (wonBySubmit && !document.activeElement?.closest(".cm-editor"))
      solvedRef.current?.focus({ preventScroll: true });
  }, [wonBySubmit]);

  // "Only the code" has no place for a result: show it when there is one.
  const { restore } = layout;
  useEffect(() => {
    if (running && max === "editor") restore();
  }, [running, max, restore]);

  // The whole day's clock: it runs on until the day is finished.
  const mockEndsAt = solve.plan?.done ? null : (challenge?.mockEndsAt ?? null);
  const page = exercise.kind === "web" || exercise.kind === "react";
  const busy = work.busy;
  const runs = (
    <>
      <Button
        variant="helper"
        className="h-11! px-4! text-[0.9375rem]! font-bold! @max-[47.5rem]:px-3! @max-[47.5rem]:text-sm!"
        disabled={busy}
        title="Run the examples (Ctrl + ')"
        onClick={() => void work.run("visible")}
      >
        {running === "run" ? <LoadingSpinnerIcon size={16} /> : null}
        Run
      </Button>
      <Button
        variant={solved ? "helper" : "primary"}
        className="h-11! px-4! text-[0.9375rem]! font-bold! @max-[47.5rem]:px-3! @max-[47.5rem]:text-sm!"
        disabled={busy}
        title="Run every test and record it (Ctrl + Enter)"
        onClick={() => void work.submit()}
      >
        {running === "submit" || work.submitter.sending ? (
          <LoadingSpinnerIcon size={16} />
        ) : null}
        {work.withTests ? "Submit" : "Mark as done"}
      </Button>
    </>
  );

  const showHelp = (help: "answer" | null) => {
    if (max && max !== "problem") layout.restore();
    if (help) solve.side.onHelp(help);
    solve.side.onTab("help");
    work.setPhoneView("problem");
  };

  return (
    <SolveFrame
      label={`Coding exercise: ${exercise.title}`}
      panelRef={work.panelRef}
      gridRef={layout.setContainer}
      gridStyle={
        {
          "--problem-w": `${layout.layout.problemWidth}%`,
          "--results-h": `${layout.layout.resultsHeight}%`,
          "--code-font-size": `${layout.layout.fontSize}px`,
        } as CSSProperties
      }
      typing={keyboardOpen}
      height={work.visibleHeight ?? undefined}
      plan={solve.plan}
      onBack={solve.leave}
      onList={solve.me ? () => solve.setList(true) : undefined}
      only={
        keyboardOpen
          ? "right"
          : max
            ? max === "problem"
              ? "left"
              : "right"
            : null
      }
      timer={
        mockEndsAt ? (
          <MinutesLeft endsAt={mockEndsAt} className="px-3 text-sm" />
        ) : (
          <SolveTimer timer={work.timer} solved={solved} />
        )
      }
      headExtra={
        <>
          {max ? (
            <Button
              variant="helper"
              className="h-11! @max-[47.5rem]:hidden"
              onClick={layout.restore}
            >
              Show all parts
            </Button>
          ) : null}
          <div className="relative">
            {shortcuts ? (
              <ShortcutsBox onClose={() => setShortcuts(false)} />
            ) : null}
          </div>
        </>
      }
      menu={
        <SolveMenu
          work={work}
          plan={solve.plan}
          linkState={solve.state}
          timed={!mockEndsAt && !solved}
          reportPath={`/support/new?${new URLSearchParams({
            type: "problem",
            from: `${pathname}${search}`,
            fromLabel: exercise.title,
            courseId: lesson.assignment.courseId,
          })}`}
          onShortcuts={() => setShortcuts(true)}
        />
      }
      notice={
        <>
          <p className="sr-only" aria-live="polite" role="status">
            {work.announcement}
          </p>
          {keyboardOpen && mockEndsAt ? (
            <p className="px-4 py-1.5 text-right text-sm">
              <MinutesLeft endsAt={mockEndsAt} />
            </p>
          ) : null}
          {layout.dragging ? (
            // Keeps the pointer over the page, not the preview frame.
            <div
              aria-hidden="true"
              className={`fixed inset-0 z-50 ${layout.dragging === "width" ? "cursor-col-resize" : "cursor-row-resize"}`}
            />
          ) : null}
          {work.editorTarget && !keyboardOpen ? (
            <DoItInEditorInstallLine shown={work.editorChosen} />
          ) : null}
          {draft.fromOlderVersion ? (
            <div
              role="status"
              className="mx-3 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-[color-mix(in_srgb,var(--code-warn)_12%,transparent)] px-4 py-2 text-sm @max-[47.5rem]:mx-0 @max-[47.5rem]:mb-0 @max-[47.5rem]:rounded-none"
            >
              This problem was updated. Your code is kept.
              <button
                type="button"
                onClick={draft.resetToStarter}
                className={NOTICE_BUTTON}
              >
                Start from the new code
              </button>
              <button
                type="button"
                onClick={draft.dismissOlderVersion}
                className={NOTICE_BUTTON}
              >
                Keep my code
              </button>
            </div>
          ) : null}
        </>
      }
      view={work.phoneView}
      views={VIEWS}
      onView={work.setPhoneView}
      runs={runs}
      left={
        <ProblemSide
          {...solve.side}
          title={exercise.title}
          statement={exercise.statement}
          difficulty={exercise.difficulty}
          minutes={exercise.estimatedMinutes}
          lesson={lesson}
          under={
            exercise.settings.bestOnDesktop ? (
              <p className="mt-5 hidden text-sm text-(--soft) @max-[47.5rem]:block">
                This problem is easier on a bigger screen, but it works here
                too.
              </p>
            ) : null
          }
          onLoadCode={work.loadCode}
        />
      }
      divider={
        <Divider
          quiet
          axis="width"
          value={layout.layout.problemWidth}
          min={layout.limits.problemWidth[0]}
          max={layout.limits.problemWidth[1]}
          label="Resize the problem and the code"
          className="w-3!"
          onPointerDown={layout.startDrag("width")}
          onKeyDown={layout.dividerKeys("width")}
          onReset={() => layout.resetSize("width")}
        />
      }
      right={
        <CodeSide
          work={work}
          lesson={lesson}
          won={won}
          runs={runs}
          onReload={onReload}
        >
          {page && !won ? (
            <ResultsPane
              kind={exercise.kind}
              withTests={work.withTests}
              idPrefix={`${work.ids}-results`}
              tab={work.resultsTab}
              onTabChange={work.setResultsTab}
              report={work.report}
              consoleLines={work.consoleLines}
              onClearConsole={() => work.setConsoleLines([])}
              onPreviewMessage={work.onPreviewMessage}
              previewInput={work.previewInput}
              showHiddenDetails={
                exercise.settings.showHiddenInputs && running === null
              }
              onGoToLine={work.goToLine}
            />
          ) : (
            <ResultArea
              work={work}
              lesson={lesson}
              onHelp={() => showHelp(null)}
              solved={
                won ? (
                  <SolvedBox
                    headingRef={solvedRef}
                    total={submitResult?.totalCount ?? testCount(lesson)}
                    plan={solve.plan}
                    challenge={challenge}
                    me={solve.me}
                    linkState={solve.state}
                    onBack={solve.goBack}
                    onCompare={
                      exercise.hasEditorial &&
                      !lesson.quickCheck &&
                      lesson.assignment.solutionPolicy !== "never"
                        ? () => showHelp("answer")
                        : null
                    }
                  />
                ) : null
              }
            />
          )}
        </CodeSide>
      }
    >
      {keyboardOpen ? (
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => void work.run("visible")}
          disabled={busy}
          aria-label="Run the examples"
          className={`absolute right-3 bottom-14 z-10 inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-(--accent) px-4 text-sm! font-semibold! text-(--on-accent) shadow-lg ${FOCUS_RING}`}
        >
          {running === "run" ? (
            <LoadingSpinnerIcon size={16} className="text-current!" />
          ) : (
            <Play size={16} weight="fill" aria-hidden="true" />
          )}
          Run
        </button>
      ) : null}
      {solve.side.help === "idea" && solve.side.idea?.kind === "clip" ? (
        <IdeaClip
          idea={solve.side.idea}
          onClose={() => solve.side.onHelp(null)}
        />
      ) : null}
      {solve.list && solve.me ? (
        <SolveList
          me={solve.me}
          basics={solve.basics}
          activeId={solve.plan?.rowId ?? null}
          onClose={() => solve.setList(false)}
        />
      ) : null}
    </SolveFrame>
  );
}

const NOTICE_BUTTON = `cursor-pointer rounded border-0 bg-transparent p-0 text-sm! font-semibold! text-(--text) underline underline-offset-2 ${FOCUS_RING}`;

const testCount = ({ exercise }: CodingLesson) =>
  (exercise.tests.format === "cases"
    ? exercise.tests.cases
    : exercise.tests.tests
  ).length + (exercise.serverCases?.length ?? 0);

/** A quiet clock; a press hides it. The rest of it is in "⋯". */
function SolveTimer({
  timer,
  solved,
}: {
  timer: PracticeTimer;
  solved: boolean;
}) {
  const left = timer.remaining;
  const warn = !solved && left !== null && left <= 300;
  return (
    <button
      type="button"
      onClick={timer.toggleHidden}
      aria-pressed={!timer.hidden}
      title={timer.hidden ? "Show the timer" : "Hide the timer"}
      className={cn(
        "flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-[10px] border-0 bg-transparent px-3 text-sm! font-semibold! tabular-nums hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] @max-[47.5rem]:px-2",
        FOCUS_RING,
        warn ? "text-(--code-warn)" : "text-(--soft)",
      )}
    >
      <Timer size={20} aria-hidden="true" />
      <span className="sr-only">Timer</span>
      {timer.hidden ? null : (
        <span>
          {solved
            ? "Done"
            : timer.timeUp
              ? "Time is up"
              : clock(left === null ? timer.seconds : Math.max(left, 0))}
        </span>
      )}
    </button>
  );
}
