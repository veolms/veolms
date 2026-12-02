import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type {
  CodingFile,
  CodingLesson,
  SubmitCodingResponse,
} from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import {
  CodeEditor,
  languageForPath,
  type CodeEditorHandle,
} from "../../coding-practice/editor/CodeEditor";
import { runLab, submissionBody } from "../../coding-practice/learner/labRun";
import { TestResultView } from "../../coding-practice/learner/TestResultView";
import { useActiveTime } from "../../coding-practice/learner/useActiveTime";
import {
  editableOnly,
  useCodingDraft,
} from "../../coding-practice/learner/useCodingDraft";
import { usePracticeTimer } from "../../coding-practice/learner/usePracticeTimer";
import {
  useSubmitWithRetry,
  type SubmitOutcome,
} from "../../coding-practice/learner/useSubmitWithRetry";
import {
  createRunner,
  type RunReport,
} from "../../coding-practice/runner/runner";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { DiscussionMarkdown } from "../../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../../learning/discussion-editor/types";

interface NoteLabPanelProps {
  lesson: CodingLesson;
  /** Where "Open full lab" goes; missing when the course address is unknown. */
  fullLabPath: string | undefined;
  fullLabState: { practiceFrom: string };
}

const HAIRLINE = "border-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/** The lab's word on a submit: what the server recorded, never the local run. */
function SubmitVerdict({ outcome }: { outcome: SubmitOutcome }) {
  const heading = (text: string, good: boolean, detail: ReactNode) => (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pt-3">
      <h3
        className={`text-lg font-bold ${good ? "text-(--code-pass)" : "text-(--code-fail)"}`}
      >
        {text}
      </h3>
      {detail ? (
        <span className="text-sm text-(--text-secondary)">{detail}</span>
      ) : null}
    </div>
  );
  if (outcome.kind === "passed" || outcome.kind === "failed") {
    const { passedCount, totalCount } = outcome.response;
    if (outcome.kind === "passed" && totalCount === 0)
      return heading("Done", true, "Marked as done.");
    return heading(
      outcome.kind === "passed" ? "Accepted" : "Wrong Answer",
      outcome.kind === "passed",
      `${passedCount} / ${totalCount} passed`,
    );
  }
  if (outcome.kind === "saving") {
    return (
      <div className="px-4 pt-3 text-sm text-(--text)">
        <p className="font-semibold">
          {outcome.passed ? "Passed. Saving…" : "Saving your submit…"}
        </p>
        <p className="mt-0.5 text-(--text-secondary)">
          We could not reach the server. Your code is safe on this device and
          will be sent when you are back online.
        </p>
      </div>
    );
  }
  if (outcome.kind === "updated") {
    return (
      <p className="px-4 pt-3 text-sm text-(--text)">
        This lab was just updated. Open the full lab to get the new tests; your
        code is kept.
      </p>
    );
  }
  return (
    <p className="px-4 pt-3 text-sm text-(--code-fail)">{outcome.message}</p>
  );
}

/**
 * The lab inside a note: the task, one editor, Run, Submit and Reset, and
 * the test list. Time and credit count as on the lab page (same hooks).
 * The runner is made when this opens and is let go when it closes.
 */
export function NoteLabPanel({
  lesson,
  fullLabPath,
  fullLabState,
}: NoteLabPanelProps) {
  const { exercise } = lesson;
  const activeTime = useActiveTime();
  const draft = useCodingDraft(lesson, activeTime);
  const timer = usePracticeTimer(
    lesson.assignment.id,
    exercise.settings.mode === "machine_coding"
      ? (exercise.settings.timeLimitMinutes ?? 45)
      : null,
    {
      solved: lesson.state.passed,
      bestSolveSeconds: lesson.state.bestSolveSeconds,
    },
  );
  // Stable, unlike `timer` (a new object every second).
  const { touch: touchTimer, pause: pauseTimer } = timer;
  const runner = useMemo(() => createRunner(), []);
  useEffect(() => () => runner.dispose(), [runner]);

  const [report, setReport] = useState<RunReport | null>(null);
  const [shown, setShown] = useState<"run" | "submit">("run");
  const [running, setRunning] = useState<"run" | "submit" | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const editor = useRef<CodeEditorHandle | null>(null);
  // The code last submitted: what the server has once it answers.
  const submitted = useRef<CodingFile[]>([]);

  const statement = useMemo(
    () => createDiscussionDraft(exercise.statement),
    [exercise.statement],
  );
  const file = draft.files.find((item) => !item.readOnly);

  const recorded = useCallback(
    (response: SubmitCodingResponse) => {
      draft.markSaved(
        editableOnly(
          submitted.current.length ? submitted.current : draft.latestFiles(),
        ),
      );
      if (response.passed) {
        // Solved (the server's word, also for a submit sent again later).
        pauseTimer();
        setAnnouncement(
          response.totalCount === 0
            ? "Marked as done."
            : `All ${response.totalCount} tests passed. Practice done.`,
        );
      } else {
        setAnnouncement(
          `${response.passedCount} of ${response.totalCount} tests passed.`,
        );
      }
    },
    [draft, pauseTimer],
  );
  const submitter = useSubmitWithRetry(lesson, recorded);

  // A ref, not the state: two clicks in one moment must not start two runs.
  const runningRef = useRef(false);
  const run = useCallback(
    async (scope: "visible" | "all") => {
      if (runningRef.current) return null;
      runningRef.current = true;
      touchTimer();
      setRunning(scope === "all" ? "submit" : "run");
      setShown(scope === "all" ? "submit" : "run");
      submitter.clearOutcome();
      setAnnouncement(
        scope === "all" ? "Running all tests." : "Running the examples.",
      );
      const files = draft.latestFiles();
      let result: RunReport;
      try {
        result = await runLab(runner, lesson, files, scope, {
          onProgress: setReport,
        });
      } finally {
        // Whatever happened, Run works again.
        runningRef.current = false;
        setRunning(null);
      }
      setReport(result);
      if (scope === "visible") {
        const passed = result.tests.filter(
          (test) => test.status === "passed",
        ).length;
        setAnnouncement(
          result.problem
            ? `Your code has an error: ${result.problem.message}`
            : `${passed} of ${result.tests.length} examples passed.`,
        );
      }
      return { result, files };
    },
    [runner, lesson, draft, submitter, touchTimer],
  );

  const submit = useCallback(async () => {
    const ran = await run("all");
    if (!ran) return;
    // The code that was tested, not whatever the editor holds by now.
    const { result, files } = ran;
    submitted.current = files;
    if (
      !result.problem &&
      result.tests.every((test) => test.status === "passed")
    )
      timer.pause();
    submitter.submit(
      submissionBody(lesson, files, result, {
        solveSeconds: timer.seconds,
        activeSeconds: activeTime.take(),
      }),
    );
  }, [run, submitter, lesson, timer, activeTime]);

  const goToLine = useCallback((_file: string, line: number) => {
    editor.current?.goToLine(line);
  }, []);

  const outcome = submitter.outcome;
  const passed =
    lesson.state.passed ||
    outcome?.kind === "passed" ||
    (outcome?.kind === "saving" && outcome.passed);
  // The same rule as the lab page's Editorial tab: the server says the
  // solution may be opened, and the author wrote one.
  const solutionOpen =
    lesson.state.passed &&
    lesson.state.solutionAvailable &&
    exercise.hasEditorial;
  const busy = running !== null;

  let results: ReactNode;
  if (shown === "submit" && (running === "submit" || !outcome)) {
    results = (
      <p
        role="status"
        className="flex items-center gap-2 px-4 py-4 text-sm text-(--text-secondary)"
      >
        <LoadingSpinnerIcon size={16} />
        {running === "submit" ? "Running all tests…" : "Sending your result…"}
      </p>
    );
  } else {
    results = (
      <>
        {shown === "submit" && outcome ? (
          <SubmitVerdict outcome={outcome} />
        ) : null}
        <TestResultView
          report={report}
          kind={exercise.kind}
          showHiddenDetails={exercise.settings.showHiddenInputs}
          onGoToLine={goToLine}
          hideVerdict={shown === "submit"}
        />
      </>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-4 sm:px-5">
        <h2 className="min-w-0 flex-1 text-base font-bold text-(--text)">
          {exercise.title}
        </h2>
        {passed ? (
          <span className="inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-(--code-pass)">
            <CheckCircle size={16} weight="fill" aria-hidden="true" />
            Solved
          </span>
        ) : null}
        {exercise.estimatedMinutes ? (
          <span className="text-[0.8125rem] text-(--text-secondary)">
            about {exercise.estimatedMinutes} min
          </span>
        ) : null}
      </div>
      <div className="px-4 pt-2 text-[0.9375rem] sm:px-5">
        <DiscussionMarkdown content={statement} label="Task" />
      </div>
      <div
        className={`mx-4 mt-3 h-64 overflow-hidden rounded-xl border sm:mx-5 sm:h-72 ${HAIRLINE}`}
      >
        {file ? (
          <CodeEditor
            key={file.path}
            value={file.content}
            onChange={(value) => draft.updateFile(file.path, value)}
            onUserEdit={touchTimer}
            language={languageForPath(file.path)}
            label={`Code editor, ${file.path}`}
            onRun={() => void run("visible")}
            onSubmit={() => void submit()}
            errorLine={
              report?.problem?.file === file.path
                ? report.problem.line
                : undefined
            }
            handleRef={(handle) => {
              editor.current = handle;
            }}
          />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3 sm:px-5">
        <Button
          variant="quiet"
          elevation="flat"
          disabled={busy}
          onClick={() => void run("visible")}
        >
          {running === "run" ? (
            <LoadingSpinnerIcon size={16} />
          ) : (
            <Play size={16} weight="fill" aria-hidden="true" />
          )}
          Run
        </Button>
        <Button
          elevation="flat"
          disabled={busy || submitter.sending}
          onClick={() => void submit()}
        >
          {running === "submit" || submitter.sending ? (
            <LoadingSpinnerIcon size={16} />
          ) : null}
          Submit
        </Button>
        <div className="ml-auto">
          {confirmReset ? (
            <span className="inline-flex flex-wrap items-center gap-2 text-sm text-(--text-secondary)">
              Replace your code with the starter?
              <Button
                variant="danger"
                elevation="flat"
                className="h-9"
                onClick={() => {
                  draft.resetToStarter();
                  setConfirmReset(false);
                }}
              >
                Reset
              </Button>
              <Button
                variant="quiet"
                elevation="flat"
                className="h-9"
                onClick={() => setConfirmReset(false)}
              >
                Keep my code
              </Button>
            </span>
          ) : (
            <Button
              variant="quiet"
              elevation="flat"
              disabled={busy}
              onClick={() => setConfirmReset(true)}
            >
              <ArrowCounterClockwise
                size={16}
                weight="bold"
                aria-hidden="true"
              />
              Reset
            </Button>
          )}
        </div>
      </div>
      <div
        className={`mt-3 border-t ${HAIRLINE}`}
        aria-label="Test results"
        role="region"
      >
        {results}
      </div>
      <div
        className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-3 text-[0.8125rem] text-(--text-secondary) sm:px-5 ${HAIRLINE}`}
      >
        {fullLabPath ? (
          <Link
            to={fullLabPath}
            state={fullLabState}
            className={`rounded font-semibold text-(--accent-ink,var(--accent)) underline underline-offset-2 ${FOCUS_RING}`}
          >
            Open full lab
          </Link>
        ) : null}
        <span>
          {solutionOpen
            ? "See the solution on the full lab"
            : "Hints and the solution are on the full lab"}
        </span>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
