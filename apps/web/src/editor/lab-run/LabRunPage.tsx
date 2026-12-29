import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useNativeBridge } from "@veolms/react-webview-bridge";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { CodingLesson, SubmitCodingResponse } from "@veolms/contracts";
import { Button } from "../../components/Button";
import {
  CenteredLoadingSpinner,
  LoadingSpinnerIcon,
} from "../../components/LoadingSpinner";
import { runLab, submissionBody } from "../../coding-practice/learner/labRun";
import { withServerResults } from "../../coding-practice/learner/serverCheck";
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
import { useCurrentUser } from "../../services/auth";
import {
  serverChecksLab,
  useCodingPractice,
} from "../../services/coding-practice";
import { academyBrand } from "../../store/academyBrand";
import { EditorCard } from "../EditorCard";
import { editorExtensionFor } from "../editorLink";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** The view in the editor is the extension's, whatever the academy is called. */
const viewName = () =>
  academyBrand().legacy?.name ??
  editorExtensionFor(window.location.origin).name;
const openFromEditor = () =>
  `Open this page from the ${viewName()} view in your editor.`;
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
  // Another account signing in empties the cache: seen here, so the lab is
  // asked for again.
  useCurrentUser();
  const practice = useCodingPractice(assignmentId);
  if (!assignmentId)
    return (
      <EditorCard
        title="This page needs a lab"
        note={`Open a lab from the editor's ${viewName()} view.`}
      />
    );
  if (practice.isPending)
    return (
      <main className="min-h-dvh">
        <CenteredLoadingSpinner
          className="min-h-dvh"
          label="Loading the lab"
          size={24}
        />
      </main>
    );
  // A lost connection keeps the lab that is here; a refusal does not.
  const refused = [401, 403, 404].includes(getApiError(practice.error).status);
  if (!practice.data || refused)
    return (
      <EditorCard
        title="This lab did not open"
        note={getApiError(practice.error).message}
      >
        <Button onClick={() => void practice.refetch()}>Try again</Button>
      </EditorCard>
    );
  return <LabRun lesson={practice.data} />;
}

function LabRun({ lesson }: { lesson: CodingLesson }) {
  const { exercise } = lesson;
  const assignmentId = lesson.assignment.id;
  const runner = useMemo(() => createRunner(), []);
  const leftRef = useRef(false);
  useEffect(() => {
    leftRef.current = false;
    return () => {
      leftRef.current = true;
      runner.dispose();
    };
  }, [runner]);

  const [report, setReport] = useState<RunReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  // Apart from the check's: Run in the terminal says nothing about the check.
  const [runNote, setRunNote] = useState<string | null>(null);
  const [ignoredEdits, setIgnoredEdits] = useState(false);
  const statement = useMemo(
    () => createDiscussionDraft(exercise.statement),
    [exercise.statement],
  );
  // A node or function lab turns green in the editor only when the server
  // has answered; what this device ran is never enough.
  const answered = useCallback(
    (response: SubmitCodingResponse) => {
      if (
        !serverChecksLab(exercise.kind) ||
        response.check.status !== "checked"
      )
        return;
      const total = response.totalCount;
      void editor
        .labResult(
          assignmentId,
          total === 0
            ? { passed: 1, total: 1 }
            : { passed: response.passedCount, total },
        )
        .catch(() => {});
    },
    [assignmentId, exercise.kind],
  );
  const submitter = useSubmitWithRetry(lesson, answered);
  // The bridge gave up connecting: this is a plain browser, not the editor.
  const outsideEditor = useNativeBridge().state === "unavailable";

  // A ref, not the state: two clicks in one moment must not start two runs.
  const runningRef = useRef(false);
  const check = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setChecking(true);
    setCheckNote(null);
    setRunNote(null);
    setIgnoredEdits(false);
    submitter.clearOutcome();
    try {
      const read = await editor.readLabFiles(assignmentId);
      if (leftRef.current) return;
      if (!read) {
        setCheckNote(openFromEditor());
        return;
      }
      setIgnoredEdits(read.ignoredEdits);
      const files = overlayFiles(exercise.starterFiles, read.files);
      const result = await runLab(runner, lesson, files, "all", {
        onProgress: setReport,
      });
      if (result.cancelled) return;
      setReport(result);
      // The editor shows the count in its list and status bar; a failed
      // report only means it shows nothing new.
      // A lab with no tests is done once checked, as the server records it.
      const total = result.tests.length;
      const passed = result.tests.filter(
        (test) => test.status === "passed",
      ).length;
      // A pass on a node or function lab waits for the server (see `answered`).
      if (!serverChecksLab(exercise.kind) || passed < total) {
        void editor
          .labResult(
            assignmentId,
            total === 0 ? { passed: 1, total: 1 } : { passed, total },
          )
          .catch(() => {});
      }
      // The tested files, not whatever is on disk by now.
      submitter.submit(submissionBody(lesson, files, result));
    } catch (error) {
      setCheckNote(
        error instanceof Error ? error.message : "Something went wrong.",
      );
    } finally {
      runningRef.current = false;
      setChecking(false);
    }
  }, [
    assignmentId,
    exercise.kind,
    exercise.starterFiles,
    lesson,
    runner,
    submitter,
  ]);

  const [starting, setStarting] = useState(false);
  const run = () => {
    setStarting(true);
    setRunNote(null);
    void editor
      .runLab(assignmentId)
      .catch(() => setRunNote("The lab could not be run. Try again."))
      .finally(() => setStarting(false));
  };

  const outcome = submitter.outcome;
  const busy = checking;

  let results;
  if (checkNote) {
    results = <p className="px-4 py-4 text-sm text-(--text)">{checkNote}</p>;
  } else if (checking || (report && !outcome)) {
    results = (
      <p
        role="status"
        className="flex items-center gap-2 px-4 py-4 text-sm text-(--text-secondary)"
      >
        <LoadingSpinnerIcon size={16} />
        {checking ? "Running all tests…" : "Sending your result…"}
      </p>
    );
  } else {
    results = (
      <>
        {outcome ? <SubmitVerdict outcome={outcome} /> : null}
        <TestResultView
          report={
            report && outcome?.kind === "different"
              ? withServerResults(report, outcome.response.check.results)
              : report
          }
          kind={exercise.kind}
          showHiddenDetails={exercise.settings.showHiddenInputs}
          hideVerdict={report !== null}
          // Outside the editor there is no button to press.
          emptyText={
            outsideEditor
              ? "Results show here after “Check my answer”."
              : "Press “Check my answer” to see your results."
          }
        />
      </>
    );
  }

  // The editor's panel header already shows the lab's title and whether it is solved.
  return (
    <main className="mx-auto w-full max-w-3xl pb-6 text-(--text)">
      <div className="px-4 pt-4 text-[0.9375rem] sm:px-5">
        <DiscussionMarkdown content={statement} label="Task" />
      </div>
      {outsideEditor ? (
        <p className="px-4 pt-3 text-sm text-(--text-secondary) sm:px-5">
          {openFromEditor()}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2 px-4 pt-3 sm:px-5">
          <Button
            elevation="flat"
            disabled={busy || submitter.sending}
            onClick={() => void check()}
          >
            {checking || submitter.sending ? (
              <LoadingSpinnerIcon size={16} />
            ) : null}
            Check my answer
          </Button>
          <Button
            variant="quiet"
            elevation="flat"
            disabled={starting}
            onClick={run}
          >
            <Play size={16} weight="fill" aria-hidden="true" />
            Run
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
        {runNote ? (
          <p className="px-4 pt-4 text-sm text-(--text)">{runNote}</p>
        ) : null}
        {results}
      </div>
    </main>
  );
}
