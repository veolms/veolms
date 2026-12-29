import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  CodingFile,
  CodingLesson,
  SubmitCodingResponse,
} from "@veolms/contracts";
import type { CodeEditorHandle } from "../editor/CodeEditor";
import { useHydrated } from "../../courses/viewerCourseState";
import type { EditorOpenTarget } from "../../editor/editorLink";
import { useEditorOutline } from "../../services/editor";
import { useEmbedMode } from "../../shell/embedMode";
import {
  createRunner,
  type ConsoleEntry,
  type PreviewInput,
  type RunReport,
} from "../runner/runner";
import type { ProblemTab, SubmitResult } from "./ProblemPane";
import type { ResultsTab } from "./ResultsPane";
import { draftsFrom, parameterNames, type CaseDraft } from "./testcases";
import { editableOnly, useCodingDraft } from "./useCodingDraft";
import { useActiveTime } from "./useActiveTime";
import { usePracticeTimer } from "./usePracticeTimer";
import { serverChecksLab } from "../../services/coding-practice";
import { serverCasesOf } from "../runner/ServerCases";
import { runLab, submissionBody, submissionResults } from "./labRun";
import {
  CHECKING_TEXT,
  COULD_NOT_CHECK_TEXT,
  DIFFERENT_TEXT,
  withServerResults,
  failedBigTests,
  serverDisagrees,
} from "./serverCheck";
import { useKeyboardOpen } from "./useKeyboardOpen";
import { useSubmitWithRetry } from "./useSubmitWithRetry";
import { useWorkspaceLayout, type WorkspaceScreen } from "./useWorkspaceLayout";

export type PhoneView = "problem" | "code" | "result";

/**
 * What a learner's workspace does, whatever it looks like: the draft, the
 * timer, running and submitting, and what came back.
 */
export function useWorkspace({
  lesson,
  onPassed,
  screen = "practice",
  firstPhoneView = "problem",
}: {
  lesson: CodingLesson;
  /** The exercise was passed (or, without tests, marked done). */
  onPassed: () => void;
  /** The challenge's screen says everything about a run in one place. */
  screen?: WorkspaceScreen;
  /** The part a phone opens with. */
  firstPhoneView?: PhoneView;
}) {
  const ids = useId();
  const { exercise } = lesson;
  /**
   * Staff trying the newest version as a student: Run and Submit work in
   * the browser; no code, submit, time or progress is saved.
   */
  const preview = lesson.preview === true;
  const embedded = useEmbedMode();
  const hydrated = useHydrated();
  const { courseId, lessonId, id: labId } = lesson.assignment;
  // "Do it in VS Code": the labs the extension runs itself.
  const runsLocally = Boolean(
    lessonId &&
    hydrated &&
    !embedded &&
    !preview &&
    (exercise.kind === "function" || exercise.kind === "node"),
  );
  // And only one it will find: its list of the course leaves out courses not
  // joined, note-only labs and locked lessons.
  const listedInEditor = useEditorOutline(courseId, {
    enabled: runsLocally,
  }).data?.sections.some((section) =>
    section.lessons.some((row) =>
      row.labs?.some((l) => l.assignmentId === labId),
    ),
  );
  const editorTarget: EditorOpenTarget | null =
    runsLocally && lessonId && listedInEditor
      ? { courseId, lessonId, kind: "lab", labId }
      : null;
  const [editorChosen, setEditorChosen] = useState(false);
  const activeTime = useActiveTime();
  const draft = useCodingDraft(lesson, activeTime);
  // Starts when the learner does (types, runs or submits), not on open.
  const timer = usePracticeTimer(
    preview ? `preview:${lesson.assignment.id}` : lesson.assignment.id,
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
  const [submitResult, setSubmitResult] = useState<SubmitResult | null>(null);
  // Function questions: the examples as editable cases (Testcase tab).
  const [caseDrafts, setCaseDrafts] = useState<CaseDraft[]>(() =>
    exercise.tests.format === "cases" ? draftsFrom(exercise.tests.cases) : [],
  );
  const parameters = useMemo(
    () =>
      parameterNames(
        exercise.starterFiles,
        exercise.entry.file,
        exercise.entry.name,
      ),
    [exercise],
  );
  const runner = useMemo(() => createRunner(), []);
  useEffect(() => () => runner.dispose(), [runner]);

  const [activePath, setActivePath] = useState(
    exercise.starterFiles.find(
      (file) => file.path === exercise.entry.file && !file.readOnly,
    )?.path ??
      exercise.starterFiles.find((file) => !file.readOnly)?.path ??
      exercise.starterFiles[0]?.path ??
      "",
  );
  const [problemTab, setProblemTab] = useState<ProblemTab>("problem");
  // Without tests, practice is free-form: Run shows the output, and
  // Submit ("Mark as done") records it as done.
  const serverCases = useMemo(() => serverCasesOf(exercise), [exercise]);
  const [serverResults, setServerResults] = useState<
    SubmitCodingResponse["check"]["results"]
  >([]);
  const withTests =
    serverCases.length > 0 ||
    (exercise.tests.format === "cases"
      ? exercise.tests.cases.length > 0
      : exercise.tests.tests.length > 0);
  const outputTab: ResultsTab =
    exercise.kind === "function" || exercise.kind === "node"
      ? "console"
      : "preview";
  const hasCasePanel = exercise.kind === "function" && caseDrafts.length > 0;
  const [resultsTab, setResultsTab] = useState<ResultsTab>(
    hasCasePanel && screen === "practice"
      ? "testcase"
      : withTests && outputTab === "console"
        ? "tests"
        : outputTab,
  );
  const [phoneView, setPhoneView] = useState<PhoneView>(firstPhoneView);
  const [report, setReport] = useState<RunReport | null>(null);
  // The latest run, for the server's answer to come back and lie over.
  const reportRef = useRef(report);
  reportRef.current = report;
  const [consoleLines, setConsoleLines] = useState<ConsoleEntry[]>([]);
  const [running, setRunning] = useState<"run" | "submit" | null>(null);
  // What the results on show came from.
  const [ran, setRan] = useState<"run" | "submit" | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [editorFocused, setEditorFocused] = useState(false);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const pendingLine = useRef<number | null>(null);
  const { keyboardOpen, visibleHeight } = useKeyboardOpen(editorFocused);
  const panelRef = useRef<HTMLElement | null>(null);
  const layout = useWorkspaceLayout(screen);
  const max = layout.maximized;
  const { restore } = layout;
  // Escape gives a maximised pane its place back (outside the editor, where
  // Escape belongs to the editor).
  useEffect(() => {
    if (!max) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest(".cm-editor")) return;
      restore();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [max, restore]);

  // The code last submitted, until the server's first answer acknowledges it.
  const submittedFiles = useRef<CodingFile[] | null>(null);
  const recorded = useCallback(
    (response: SubmitCodingResponse) => {
      // Once: a later check verdict must not mark newer edits as saved.
      if (submittedFiles.current) {
        draft.markSaved(editableOnly(submittedFiles.current));
        submittedFiles.current = null;
      }
      const { status } = response.check;
      if (status === "checking" || status === "error") {
        // Nothing counts yet: the counts stay the ones from this device.
        setSubmitResult((current) =>
          current
            ? {
                ...current,
                attempts: response.state.attempts,
                pending: false,
                serverState: status,
              }
            : current,
        );
        setAnnouncement(
          status === "checking" ? CHECKING_TEXT : COULD_NOT_CHECK_TEXT,
        );
        return;
      }
      setServerResults(response.check.results);
      const [bigFailure] = failedBigTests(response.check.results, serverCases);
      // The server failed a run this device passed: its failing tests show.
      const different = serverDisagrees(response, serverCases);
      const shown =
        different && reportRef.current
          ? withServerResults(reportRef.current, response.check.results)
          : null;
      if (shown) setReport(shown);
      setSubmitResult((current) =>
        current
          ? {
              ...current,
              passed: response.passed,
              passedCount: response.passedCount,
              totalCount: response.totalCount,
              attempts: response.state.attempts,
              pending: false,
              serverState: different ? "different" : undefined,
              firstFailure:
                (shown
                  ? firstFailureOf(shown, exercise.settings.showHiddenInputs)
                  : current.firstFailure) ??
                (bigFailure ? { ...bigFailure, hidden: false } : null),
            }
          : current,
      );
      if (response.passed) {
        // Solved (the server's word, also for a submit sent again later).
        pauseTimer();
        onPassed();
        setAnnouncement(
          response.totalCount === 0
            ? "Marked as done."
            : `All ${response.totalCount} tests passed. Practice done.`,
        );
      } else {
        setAnnouncement(
          different
            ? DIFFERENT_TEXT
            : `${response.passedCount} of ${response.totalCount} tests passed.`,
        );
      }
    },
    [
      draft,
      onPassed,
      pauseTimer,
      exercise.settings.showHiddenInputs,
      serverCases,
    ],
  );
  const submitter = useSubmitWithRetry(lesson, recorded, () => {
    pauseTimer();
    onPassed();
  });

  const activeFile =
    draft.files.find((file) => file.path === activePath) ?? draft.files[0];
  const supportFiles = exercise.supportFiles;

  const previewInput = useMemo<PreviewInput | null>(
    () =>
      exercise.kind === "function" || exercise.kind === "node"
        ? null
        : {
            kind: exercise.kind,
            files: draft.files,
            supportFiles,
            entry: exercise.entry,
            mocks: exercise.settings.mocks,
          },
    [exercise, draft.files, supportFiles],
  );

  // A ref, not the state: two clicks in one moment must not start two runs.
  const runningRef = useRef(false);
  const run = useCallback(
    async (scope: "visible" | "all") => {
      if (runningRef.current) return null;
      runningRef.current = true;
      touchTimer();
      setRunning(scope === "all" ? "submit" : "run");
      setRan(scope === "all" ? "submit" : "run");
      setResultsTab(withTests ? "tests" : outputTab);
      setPhoneView("result");
      submitter.clearOutcome();
      setServerResults([]);
      setAnnouncement(
        scope === "all"
          ? "Running all tests."
          : withTests
            ? "Running the examples."
            : "Running your code.",
      );
      const files = draft.latestFiles();
      let result: Awaited<ReturnType<typeof runner.run>>;
      try {
        result = await runLab(runner, lesson, files, scope, {
          caseDrafts,
          onProgress: setReport,
        });
      } finally {
        // Whatever happened, Run works again.
        runningRef.current = false;
        setRunning(null);
      }
      if (result.cancelled) return null;
      setReport(result);
      setConsoleLines(result.console);
      if (scope === "visible") {
        const passed = result.tests.filter(
          (test) => test.status === "passed",
        ).length;
        setAnnouncement(
          result.problem
            ? `Your code has an error: ${result.problem.message}`
            : withTests
              ? `${passed} of ${result.tests.length} examples passed.`
              : "Your code ran. See the output.",
        );
      }
      return { result, files };
    },
    [
      runner,
      lesson,
      draft,
      submitter,
      withTests,
      outputTab,
      caseDrafts,
      touchTimer,
    ],
  );

  const submit = useCallback(async () => {
    const ran = await run("all");
    if (!ran) return;
    // The code that was tested, not whatever the editor holds by now.
    const { result, files } = ran;
    const results = submissionResults(result);
    const passedCount = results.filter((item) => item.passed).length;
    const ranPassed = !result.problem && passedCount === results.length;
    // A node or function pass is the server's to confirm: it counts, and the
    // timer stops, only when the server says so. A failure stands as it is.
    const serverChecked =
      !preview &&
      ranPassed &&
      (results.length > 0 || serverCases.length > 0) &&
      serverChecksLab(exercise.kind);
    // The verdict shows at once, from this run; the server records it in
    // the background (and again later when offline).
    setSubmitResult({
      passed: ranPassed && !serverChecked,
      passedCount,
      totalCount: results.length,
      firstFailure:
        firstFailureOf(result, exercise.settings.showHiddenInputs) ?? null,
      // Until the server replies there is nothing to say but the counts.
      serverState: serverChecked ? "sending" : undefined,
      runtimeMs: result.tests.reduce((sum, test) => sum + (test.ms ?? 0), 0),
      solveSeconds: timer.seconds,
      attempts: lesson.state.attempts + 1,
      pending: !preview,
    });
    setProblemTab("result");
    setPhoneView(screen === "challenge" ? "result" : "problem");
    if (ranPassed && !serverChecked) timer.pause();
    if (preview) {
      setAnnouncement(
        `${passedCount} of ${results.length} tests passed. Preview: nothing was saved.`,
      );
      return;
    }
    const isSent = submitter.submit(
      submissionBody(lesson, files, result, {
        solveSeconds: timer.seconds,
        activeSeconds: activeTime.take(),
      }),
    );
    submittedFiles.current = isSent ? files : null;
    // An earlier answer goes out instead: nothing is on its way for this one.
    if (!isSent)
      setSubmitResult((current) => current && { ...current, pending: false });
  }, [
    run,
    submitter,
    exercise,
    lesson,
    timer,
    activeTime,
    preview,
    serverCases,
    screen,
  ]);

  // LeetCode's keys anywhere on the screen; inside the editor, the editor
  // handles them itself.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      // The target may be the window or the document, which have no
      // `closest` (pressing the keys with nothing focused threw here).
      const target = event.target;
      if (target instanceof Element && target.closest(".cm-editor")) return;
      if (event.key === "'") {
        event.preventDefault();
        void run("visible");
      } else if (event.key === "Enter") {
        event.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run, submit]);

  const goToLine = useCallback((file: string, line: number) => {
    setPhoneView("code");
    setActivePath(file);
    pendingLine.current = line;
    window.setTimeout(() => {
      if (pendingLine.current) editorRef.current?.goToLine(pendingLine.current);
      pendingLine.current = null;
    }, 0);
  }, []);

  const loadCode = useCallback(
    (files: CodingFile[]) => {
      draft.replaceFiles(files);
      setPhoneView("code");
    },
    [draft],
  );

  // On a phone with the keyboard up, the editor takes the visible screen.
  useEffect(() => {
    if (keyboardOpen) panelRef.current?.scrollIntoView({ block: "start" });
  }, [keyboardOpen]);

  // What a page under test prints, or fails with, goes to the console.
  const onPreviewMessage = useCallback(
    (message: {
      type: string;
      level?: string;
      text?: string;
      message?: string;
      line?: number;
    }) => {
      const line: ConsoleEntry | null =
        message.type === "console"
          ? {
              level: (message.level as ConsoleEntry["level"]) ?? "log",
              text: String(message.text ?? ""),
            }
          : message.type === "error"
            ? {
                level: "error",
                text: `${message.message ?? "Error"}${message.line ? ` (line ${message.line})` : ""}`,
              }
            : null;
      if (line)
        setConsoleLines((lines) =>
          lines.length >= 1000 ? lines : [...lines, line],
        );
    },
    [],
  );

  const errorLine =
    report?.problem?.file === activeFile?.path
      ? report?.problem?.line
      : report?.tests.find(
          (test) => test.status === "failed" && test.file === activeFile?.path,
        )?.line;

  const busy = running !== null || submitter.sending;
  const outcome = submitter.outcome;
  const visibleFiles = draft.files;

  return {
    ids,
    exercise,
    preview,
    editorTarget,
    editorChosen,
    setEditorChosen,
    draft,
    timer,
    submitResult,
    caseDrafts,
    setCaseDrafts,
    parameters,
    activeFile,
    setActivePath,
    problemTab,
    setProblemTab,
    serverCases,
    serverResults,
    withTests,
    hasCasePanel,
    resultsTab,
    setResultsTab,
    phoneView,
    setPhoneView,
    report,
    consoleLines,
    setConsoleLines,
    onPreviewMessage,
    running,
    ran,
    announcement,
    confirmReset,
    setConfirmReset,
    editorFocused,
    setEditorFocused,
    editorRef,
    keyboardOpen,
    visibleHeight,
    panelRef,
    layout,
    max,
    submitter,
    previewInput,
    touchTimer,
    run,
    submit,
    goToLine,
    loadCode,
    errorLine,
    busy,
    outcome,
    visibleFiles,
  };
}

/** The first failing test the learner may see, or the problem with their code. */
function firstFailureOf(
  run: Pick<RunReport, "tests" | "problem">,
  showHiddenInputs: boolean,
): SubmitResult["firstFailure"] {
  const failed = run.tests.find((test) => test.status !== "passed");
  if (failed)
    return {
      name: failed.name,
      hidden: failed.hidden && !showHiddenInputs,
      message: failed.hidden && !showHiddenInputs ? undefined : failed.message,
    };
  return run.problem
    ? { name: "Your code", hidden: false, message: run.problem.message }
    : null;
}
