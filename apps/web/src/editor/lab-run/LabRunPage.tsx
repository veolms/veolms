import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useNativeBridge } from "@veolms/react-webview-bridge";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { CodingLesson } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { runLab, submissionBody } from "../../coding-practice/learner/labRun";
import { SubmitVerdict } from "../../coding-practice/learner/SubmitVerdict";
import { TestResultView } from "../../coding-practice/learner/TestResultView";
import { overlayFiles } from "../../coding-practice/learner/useCodingDraft";
import { useSubmitWithRetry } from "../../coding-practice/learner/useSubmitWithRetry";
import {
  createRunner,
  type RunReport,
} from "../../coding-practice/runner/runner";
import { DiscussionMarkdown } from "../../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../../learning/discussion-editor/types";
import { getApiError } from "../../lib/api-error";
import { editor } from "../../native-bridge/editor";
import { productName } from "../../routing/routeDescriptors";
import { useCodingPractice } from "../../services/coding-practice";
import { EditorCard } from "../EditorCard";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const OPEN_FROM_EDITOR = `Open this page from the ${productName} view in your editor.`;
const HAIRLINE = "border-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/**
 * A local lab's page inside the editor's frame: the learner's files come from
 * the extension (`editor.readLabFiles`), and the lab's tests run and submit
 * with the same runner and submit path as the online lab.
 */
export function LabRunPage() {
  const [params] = useSearchParams();
  const id = params.get("assignment");
  const assignmentId = id && UUID.test(id) ? id : null;
  const practice = useCodingPractice(assignmentId);
  if (!assignmentId)
    return (
      <EditorCard
        title="This page needs a lab"
        note={`Open a lab from the editor's ${productName} view.`}
      />
    );
  if (practice.isPending)
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <LoadingSpinnerIcon size={24} />
      </main>
    );
  if (practice.isError)
    return (
      <EditorCard
        title="This lab did not open"
        note={getApiError(practice.error).message}
      />
    );
  return <LabRun lesson={practice.data} />;
}

function LabRun({ lesson }: { lesson: CodingLesson }) {
  const { exercise } = lesson;
  const assignmentId = lesson.assignment.id;
  const runner = useMemo(() => createRunner(), []);
  useEffect(() => () => runner.dispose(), [runner]);

  const [report, setReport] = useState<RunReport | null>(null);
  const [shown, setShown] = useState<"run" | "submit">("run");
  const [running, setRunning] = useState<"run" | "submit" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [ignoredEdits, setIgnoredEdits] = useState(false);
  const statement = useMemo(
    () => createDiscussionDraft(exercise.statement),
    [exercise.statement],
  );
  const submitter = useSubmitWithRetry(lesson, () => {});
  // The bridge gave up connecting: this is a plain browser, not the editor.
  const outsideEditor = useNativeBridge().state === "unavailable";

  // A ref, not the state: two clicks in one moment must not start two runs.
  const runningRef = useRef(false);
  const run = useCallback(
    async (scope: "visible" | "all") => {
      if (runningRef.current) return;
      runningRef.current = true;
      setRunning(scope === "all" ? "submit" : "run");
      setShown(scope === "all" ? "submit" : "run");
      setNote(null);
      setIgnoredEdits(false);
      submitter.clearOutcome();
      try {
        const read = await editor.readLabFiles(assignmentId);
        if (!read) {
          setNote(OPEN_FROM_EDITOR);
          return;
        }
        setIgnoredEdits(read.ignoredEdits);
        const files = overlayFiles(exercise.starterFiles, read.files);
        const result = await runLab(runner, lesson, files, scope, {
          onProgress: setReport,
        });
        setReport(result);
        // The tested files, not whatever is on disk by now.
        if (scope === "all")
          submitter.submit(submissionBody(lesson, files, result));
      } catch (error) {
        setNote(
          error instanceof Error ? error.message : "Something went wrong.",
        );
      } finally {
        runningRef.current = false;
        setRunning(null);
      }
    },
    [assignmentId, exercise.starterFiles, lesson, runner, submitter],
  );

  const outcome = submitter.outcome;
  const solved =
    lesson.state.passed ||
    outcome?.kind === "passed" ||
    (outcome?.kind === "saving" && outcome.passed);
  const busy = running !== null;

  let results;
  if (note) {
    results = <p className="px-4 py-4 text-sm text-(--text)">{note}</p>;
  } else if (shown === "submit" && (running === "submit" || !outcome)) {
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
          onGoToLine={() => {}}
          hideVerdict={shown === "submit"}
        />
      </>
    );
  }

  return (
    <main className="mx-auto w-full max-w-3xl pb-6 text-(--text)">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-4 sm:px-5">
        <h1 className="min-w-0 flex-1 text-xl font-bold">{exercise.title}</h1>
        {solved ? (
          <span className="inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-(--code-pass)">
            <CheckCircle size={16} weight="fill" aria-hidden="true" />
            Solved
          </span>
        ) : null}
      </div>
      <div className="px-4 pt-2 text-[0.9375rem] sm:px-5">
        <DiscussionMarkdown content={statement} label="Task" />
      </div>
      {outsideEditor ? (
        <p className="px-4 pt-3 text-sm text-(--text-secondary) sm:px-5">
          {OPEN_FROM_EDITOR}
        </p>
      ) : (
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
            Run tests
          </Button>
          <Button
            elevation="flat"
            disabled={busy || submitter.sending}
            onClick={() => void run("all")}
          >
            {running === "submit" || submitter.sending ? (
              <LoadingSpinnerIcon size={16} />
            ) : null}
            Submit
          </Button>
        </div>
      )}
      {ignoredEdits ? (
        <p className="px-4 pt-3 text-sm text-(--text-secondary) sm:px-5">
          Changes to read-only or extra files are not used by the tests.
        </p>
      ) : null}
      <div
        className={`mt-3 border-t ${HAIRLINE}`}
        aria-label="Test results"
        role="region"
      >
        {results}
      </div>
    </main>
  );
}
