import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import type { CSSProperties } from "react";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CodeIcon as CodeGlyph } from "@phosphor-icons/react/Code";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { FlaskIcon as Flask } from "@phosphor-icons/react/Flask";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { CodingLesson } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { CodeEditor, languageForPath } from "../editor/CodeEditor";
import { SymbolBar } from "../editor/SymbolBar";
import {
  DoItInEditorInstallLine,
  DoItInEditorMenu,
} from "../../quizzes/attempt/DoItInEditorButton";
import {
  CODE_TONES,
  EYEBROW,
  FOCUS_RING,
  HAIRLINE,
  IconAction,
} from "../shared/ui";
import { ProblemPane } from "./ProblemPane";
import { ResultsPane } from "./ResultsPane";
import { TestcasePanel } from "./TestcasePanel";
import { ShortcutsButton } from "./ShortcutsPanel";
import {
  QuestionNavigator,
  SaveStatusBadge,
  TimerControl,
  type QuestionNavigation,
} from "./WorkspaceHeaderParts";
import { ServerCases } from "../runner/ServerCases";
import { failedBigTests } from "./serverCheck";
import { FONT_SIZES } from "./useWorkspaceLayout";
import { useWorkspace } from "./useWorkspace";
import {
  Divider,
  MaximizeButton,
  OutcomeBar,
  PreviewBanner,
} from "./workspaceParts";

export interface CodingWorkspaceProps {
  lesson: CodingLesson;
  /** "Practice · Anchors". */
  context: string;
  /** The exercise was passed (or, without tests, marked done). */
  onPassed: () => void;
  onContinue?: () => void;
  onReload: () => void;
  /** Fills its container (the full-screen practice view) instead of a stage height. */
  fill?: boolean;
  /** Shows a Back button in the header (as the quiz does). */
  onClose?: () => void;
  /** The course's other questions: list, previous, next. */
  nav?: QuestionNavigation;
}

/**
 * Where a learner solves one exercise: the problem, the editor and the
 * results side by side on a wide screen, stacked on a tablet, and as three
 * tabs on a phone. Run checks the visible tests on the device; Submit runs
 * every test and records the result.
 */
export function CodingWorkspace({
  lesson,
  context,
  onPassed,
  onContinue,
  onReload,
  fill = false,
  onClose,
  nav,
}: CodingWorkspaceProps) {
  const {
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
  } = useWorkspace({ lesson, onPassed });

  return (
    <section
      ref={panelRef}
      aria-label={`Coding exercise: ${exercise.title}`}
      className={`@container relative flex w-full min-w-0 flex-col border-b text-(--text) ${HAIRLINE} ${CODE_TONES} ${
        keyboardOpen
          ? ""
          : fill
            ? "h-full"
            : "h-[calc(100dvh-8rem)] min-h-120 sm:h-[min(88dvh,860px)] lg:h-[min(80dvh,780px)]"
      }`}
      style={
        keyboardOpen && visibleHeight ? { height: visibleHeight } : undefined
      }
    >
      <p className="sr-only" aria-live="polite" role="status">
        {announcement}
      </p>
      {layout.dragging ? (
        // Keeps the pointer over the page, not the preview frame.
        <div
          aria-hidden="true"
          className={`fixed inset-0 z-50 ${layout.dragging === "width" ? "cursor-col-resize" : "cursor-row-resize"}`}
        />
      ) : null}

      {preview && !keyboardOpen ? <PreviewBanner /> : null}
      {keyboardOpen ? null : (
        <header
          className={`flex min-h-12 items-center gap-2 border-b px-3.5 sm:px-5 ${HAIRLINE}`}
        >
          {onClose ? (
            // The quiz's way back: a quiet arrow and a word.
            <button
              type="button"
              onClick={onClose}
              className={`-ml-2 inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem]! font-semibold! text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) active:scale-[0.98] ${FOCUS_RING}`}
            >
              <ArrowLeft size={15} weight="bold" aria-hidden="true" />
              <span>Back</span>
            </button>
          ) : null}
          {nav ? (
            <QuestionNavigator nav={nav} />
          ) : (
            <>
              <CodeGlyph
                size={16}
                weight="bold"
                aria-hidden="true"
                className="shrink-0 text-(--accent-ink,var(--accent))"
              />
              <span className={`${EYEBROW} min-w-0 truncate whitespace-nowrap`}>
                {context}
              </span>
            </>
          )}
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-(--text) @max-4xl:hidden">
            {exercise.title}
          </span>
          {/* Run and Submit sit in the top bar, as LeetCode's. */}
          <div className="ml-auto flex items-center gap-1.5 @max-2xl:hidden @4xl:ml-0">
            <Button
              variant="quiet"
              elevation="flat"
              className="h-9 px-3 text-sm! font-semibold!"
              disabled={busy}
              title="Run the examples (Ctrl + ')"
              onClick={() => void run("visible")}
            >
              {running === "run" ? (
                <LoadingSpinnerIcon size={16} />
              ) : (
                <Play size={15} weight="fill" aria-hidden="true" />
              )}
              Run
            </Button>
            <Button
              className="h-9 px-3.5 text-sm! font-semibold!"
              disabled={busy}
              title="Run every test and record it (Ctrl + Enter)"
              onClick={() => void submit()}
            >
              {running === "submit" || submitter.sending ? (
                <LoadingSpinnerIcon size={16} />
              ) : null}
              {withTests ? "Submit" : "Mark as done"}
            </Button>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {preview ? null : <SaveStatusBadge status={draft.saveStatus} />}
            {editorTarget ? (
              // Gone where Run and Submit leave the bar: phones have no VS Code.
              <DoItInEditorMenu
                target={editorTarget}
                onChosen={() => setEditorChosen(true)}
                className="@max-2xl:hidden"
                // In the page: the menu's own layer lies under this one.
                portalContainer={panelRef}
              />
            ) : null}
            <ShortcutsButton />
            {preview ? null : <TimerControl timer={timer} />}
            {lesson.state.passed ? (
              <span
                title={withTests ? "You solved this question" : "Done"}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--code-pass)_14%,transparent)] px-2 py-0.5 text-xs font-bold text-(--code-pass)"
              >
                <CheckCircle size={13} weight="fill" aria-hidden="true" />
                <span className="@max-sm:sr-only">
                  {withTests ? "Solved" : "Done"}
                </span>
              </span>
            ) : null}
          </div>
        </header>
      )}
      {editorTarget && !keyboardOpen ? (
        <DoItInEditorInstallLine shown={editorChosen} />
      ) : null}

      {draft.fromOlderVersion ? (
        <div
          role="status"
          className={`flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm ${HAIRLINE} bg-[color-mix(in_srgb,var(--code-warn)_10%,transparent)]`}
        >
          <span className="text-(--text)">
            This exercise was updated. Your code is kept.
          </span>
          <button
            type="button"
            onClick={draft.resetToStarter}
            className={`cursor-pointer rounded font-semibold text-(--accent-ink,var(--accent)) underline underline-offset-2 ${FOCUS_RING}`}
          >
            Start from the new starter
          </button>
          <button
            type="button"
            onClick={draft.dismissOlderVersion}
            className={`cursor-pointer rounded text-(--text-secondary) underline underline-offset-2 ${FOCUS_RING}`}
          >
            Keep my code
          </button>
        </div>
      ) : null}

      <div
        ref={layout.setContainer}
        style={
          {
            "--problem-w": `${layout.layout.problemWidth}%`,
            "--results-h": `${layout.layout.resultsHeight}%`,
            "--code-font-size": `${layout.layout.fontSize}px`,
          } as CSSProperties
        }
        className={`grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] ${
          max
            ? ""
            : "@2xl:@max-4xl:grid-rows-[minmax(0,2fr)_minmax(0,5fr)] @4xl:grid-cols-[minmax(0,var(--problem-w))_auto_minmax(0,1fr)]"
        }`}
      >
        <div
          className={`min-h-0 overflow-hidden @2xl:@max-4xl:border-b ${HAIRLINE} ${phoneView === "problem" ? "" : "@max-2xl:hidden"} ${keyboardOpen ? "hidden" : ""} ${max && max !== "problem" ? "@2xl:hidden" : ""}`}
        >
          <ProblemPane
            lesson={lesson}
            idPrefix={`${ids}-problem`}
            tab={problemTab}
            onTabChange={setProblemTab}
            onLoadCode={loadCode}
            result={submitResult}
            actions={
              <MaximizeButton
                pane="problem"
                maximized={max}
                onToggle={layout.toggleMaximized}
              />
            }
          />
        </div>

        {max ? null : (
          <Divider
            axis="width"
            value={layout.layout.problemWidth}
            min={layout.limits.problemWidth[0]}
            max={layout.limits.problemWidth[1]}
            label="Resize the problem and the code"
            className={`hidden @4xl:block ${keyboardOpen ? "@4xl:hidden" : ""}`}
            onPointerDown={layout.startDrag("width")}
            onKeyDown={layout.dividerKeys("width")}
            onReset={() => layout.resetSize("width")}
          />
        )}

        <div
          className={`flex min-h-0 min-w-0 flex-col ${phoneView === "problem" ? "@max-2xl:hidden" : ""} ${max === "problem" ? "@2xl:hidden" : ""}`}
        >
          <div
            className={`flex min-h-0 min-w-0 flex-1 flex-col ${phoneView === "code" ? "" : "@max-2xl:hidden"} ${max === "results" ? "@2xl:hidden" : ""}`}
          >
            <div
              className={`flex min-h-11 items-center gap-1 overflow-x-auto border-b px-2 [scrollbar-width:none] ${HAIRLINE}`}
              role="tablist"
              aria-label="Files"
            >
              {visibleFiles.map((file) => {
                const selected = file.path === activeFile?.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActivePath(file.path)}
                    className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[0.8125rem]! font-semibold! font-mono! ${FOCUS_RING} ${
                      selected
                        ? "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text)"
                        : "text-(--text-secondary) hover:bg-(--hover)"
                    }`}
                  >
                    {file.readOnly ? (
                      <LockSimple
                        size={12}
                        weight="bold"
                        aria-label="read-only"
                      />
                    ) : null}
                    {file.path}
                  </button>
                );
              })}
              <div className="ml-auto flex items-center gap-1">
                {confirmReset ? (
                  <>
                    <span className="text-xs text-(--text-secondary) whitespace-nowrap">
                      Reset all files?
                    </span>
                    <Button
                      variant="danger"
                      className="h-8 px-2.5 text-xs"
                      onClick={() => {
                        draft.resetToStarter();
                        setConfirmReset(false);
                      }}
                    >
                      Reset
                    </Button>
                    <Button
                      variant="quiet"
                      className="h-8 px-2.5 text-xs"
                      onClick={() => setConfirmReset(false)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <div
                      role="group"
                      aria-label="Code text size"
                      className="flex items-center"
                    >
                      <IconAction
                        label="Smaller code text"
                        disabled={layout.layout.fontSize <= FONT_SIZES.min}
                        onClick={() => layout.changeFontSize(-1)}
                      >
                        <span aria-hidden="true" className="text-xs font-bold">
                          A−
                        </span>
                      </IconAction>
                      <button
                        type="button"
                        title="Reset the code text size"
                        aria-label={`Code text size ${layout.layout.fontSize} pixels. Reset`}
                        onClick={layout.resetFontSize}
                        className={`h-8 min-w-7 cursor-pointer rounded-md px-1 text-[0.6875rem]! font-semibold! text-(--muted) tabular-nums hover:bg-(--hover) hover:text-(--text) ${FOCUS_RING}`}
                      >
                        {layout.layout.fontSize}
                      </button>
                      <IconAction
                        label="Larger code text"
                        disabled={layout.layout.fontSize >= FONT_SIZES.max}
                        onClick={() => layout.changeFontSize(1)}
                      >
                        <span aria-hidden="true" className="text-sm font-bold">
                          A+
                        </span>
                      </IconAction>
                    </div>
                    <IconAction
                      label="Reset to the starter code"
                      onClick={() => setConfirmReset(true)}
                    >
                      <ArrowCounterClockwise size={16} aria-hidden="true" />
                    </IconAction>
                    <MaximizeButton
                      pane="editor"
                      maximized={max}
                      onToggle={layout.toggleMaximized}
                    />
                  </>
                )}
              </div>
            </div>
            <div className="min-h-0 flex-1">
              {activeFile ? (
                <CodeEditor
                  key={activeFile.path}
                  value={activeFile.content}
                  onChange={(value) => draft.updateFile(activeFile.path, value)}
                  onUserEdit={touchTimer}
                  language={languageForPath(activeFile.path)}
                  readOnly={Boolean(activeFile.readOnly)}
                  label={`Code editor, ${activeFile.path}${activeFile.readOnly ? ", read-only" : ""}`}
                  onRun={() => void run("visible")}
                  onSubmit={() => void submit()}
                  onFocusChange={setEditorFocused}
                  errorLine={errorLine}
                  handleRef={(handle) => {
                    editorRef.current = handle;
                  }}
                />
              ) : null}
            </div>
            {editorFocused && keyboardOpen ? (
              <SymbolBar onInsert={(text) => editorRef.current?.insert(text)} />
            ) : null}
          </div>

          {max || keyboardOpen ? null : (
            <Divider
              axis="height"
              value={layout.layout.resultsHeight}
              min={layout.limits.resultsHeight[0]}
              max={layout.limits.resultsHeight[1]}
              label="Resize the code and the results"
              className="hidden @2xl:block"
              onPointerDown={layout.startDrag("height")}
              onKeyDown={layout.dividerKeys("height")}
              onReset={() => layout.resetSize("height")}
            />
          )}
          <div
            className={`min-h-0 ${phoneView === "result" ? "@max-2xl:flex-1" : "@max-2xl:hidden"} ${keyboardOpen ? "hidden" : ""} ${
              max === "results"
                ? "@2xl:flex-1"
                : max === "editor"
                  ? "@2xl:hidden"
                  : `@max-2xl:border-t ${HAIRLINE} @2xl:h-(--results-h)`
            }`}
          >
            <ResultsPane
              testcasePanel={
                hasCasePanel ? (
                  <TestcasePanel
                    drafts={caseDrafts}
                    parameters={parameters}
                    onChange={setCaseDrafts}
                  />
                ) : undefined
              }
              actions={
                <MaximizeButton
                  pane="results"
                  maximized={max}
                  onToggle={layout.toggleMaximized}
                />
              }
              kind={exercise.kind}
              withTests={withTests}
              idPrefix={`${ids}-results`}
              tab={resultsTab}
              onTabChange={setResultsTab}
              report={report}
              serverCases={
                <ServerCases
                  cases={serverCases}
                  results={serverResults}
                  checking={
                    submitter.outcome?.kind === "checking" ||
                    (submitter.sending &&
                      submitResult?.serverState === "sending")
                  }
                />
              }
              score={
                failedBigTests(serverResults, serverCases).length
                  ? {
                      passed: serverResults.filter((item) => item.passed)
                        .length,
                      total: serverResults.length,
                    }
                  : undefined
              }
              consoleLines={consoleLines}
              onClearConsole={() => setConsoleLines([])}
              onPreviewMessage={onPreviewMessage}
              previewInput={previewInput}
              showHiddenDetails={
                exercise.settings.showHiddenInputs && running === null
              }
              onGoToLine={goToLine}
            />
          </div>
        </div>
      </div>

      {keyboardOpen ? (
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => void run("visible")}
          disabled={busy}
          aria-label="Run the examples"
          className={`absolute right-3 bottom-14 z-10 inline-flex h-11 items-center gap-1.5 rounded-full bg-(--accent) px-4 text-sm! font-semibold! text-(--on-accent) shadow-lg ${FOCUS_RING}`}
        >
          {running === "run" ? (
            <LoadingSpinnerIcon size={16} className="text-current!" />
          ) : (
            <Play size={16} weight="fill" aria-hidden="true" />
          )}
          Run
        </button>
      ) : (
        <footer
          className={`border-t ${HAIRLINE} ${outcome ? "" : "@2xl:hidden"}`}
        >
          <OutcomeBar
            outcome={outcome}
            onContinue={onContinue}
            onReload={onReload}
          />
          {/* Phones only: the views and Run/Submit. On wider screens these
              are in the top bar and the shortcuts behind its keyboard
              button, so this row takes no room. */}
          <div className="flex items-center gap-2 px-3 py-2.5 sm:px-5 @2xl:hidden">
            <div
              role="tablist"
              aria-label="Views"
              className="flex gap-1 @2xl:hidden"
            >
              {(
                [
                  [
                    "problem",
                    "Problem",
                    <FileText
                      key="p"
                      size={16}
                      weight="bold"
                      aria-hidden="true"
                    />,
                  ],
                  [
                    "code",
                    "Code",
                    <CodeGlyph
                      key="c"
                      size={16}
                      weight="bold"
                      aria-hidden="true"
                    />,
                  ],
                  [
                    "result",
                    "Result",
                    <Flask
                      key="r"
                      size={16}
                      weight="bold"
                      aria-hidden="true"
                    />,
                  ],
                ] as const
              ).map(([view, label, icon]) => (
                <button
                  key={view}
                  type="button"
                  role="tab"
                  aria-selected={phoneView === view}
                  onClick={() => setPhoneView(view)}
                  className={`inline-flex h-10 cursor-pointer flex-col items-center justify-center rounded-md px-2.5 text-[0.6875rem]! font-semibold! ${FOCUS_RING} ${
                    phoneView === view
                      ? "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text)"
                      : "text-(--text-secondary)"
                  }`}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-2 @2xl:hidden">
              <Button
                variant="quiet"
                elevation="flat"
                className="text-sm! font-semibold! @max-2xl:px-3"
                disabled={busy}
                onClick={() => void run("visible")}
              >
                {running === "run" ? (
                  <LoadingSpinnerIcon size={16} />
                ) : (
                  <Play size={16} weight="fill" aria-hidden="true" />
                )}
                <span className="@max-sm:sr-only">Run</span>
              </Button>
              <Button
                className="text-sm! font-semibold! @max-2xl:px-3"
                disabled={busy}
                onClick={() => void submit()}
              >
                {running === "submit" || submitter.sending ? (
                  <LoadingSpinnerIcon size={16} />
                ) : null}
                {withTests ? "Submit" : "Mark as done"}
              </Button>
            </div>
          </div>
        </footer>
      )}
    </section>
  );
}
