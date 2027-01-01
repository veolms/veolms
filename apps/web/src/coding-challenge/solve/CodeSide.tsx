import type { CodingLesson } from "@veolms/contracts";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { TextAaIcon as TextAa } from "@phosphor-icons/react/TextAa";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/Button";
import {
  CodeEditor,
  languageForPath,
} from "../../coding-practice/editor/CodeEditor";
import { SymbolBar } from "../../coding-practice/editor/SymbolBar";
import { FONT_SIZES } from "../../coding-practice/learner/useWorkspaceLayout";
import {
  Divider,
  OutcomeBar,
} from "../../coding-practice/learner/workspaceParts";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { cn } from "../../lib/utils";
import type { Work } from "./ResultArea";
import { ICON_BUTTON, NOT_ON_PHONE } from "./SolveFrame";

const SAVE_WORDS = {
  saved: "Saved",
  saving: "Saving…",
  unsaved: "Editing",
  offline: "Saved on this device",
};
/** What only these say: a submit that could not be sent or counted. */
const TROUBLE = ["saving", "earlierPassed", "updated", "error"];

/** The right card: the code, and what came of running it. */
export function CodeSide({
  work,
  lesson,
  won,
  runs,
  onReload,
  children,
}: {
  work: Work;
  lesson: CodingLesson;
  /** The solved box is on show. */
  won: boolean;
  /** Run and Submit. They stand above the result, whose height never changes. */
  runs: ReactNode;
  onReload: () => void;
  /** The result, or a page's own results with their tabs. */
  children: ReactNode;
}) {
  const { layout, max, keyboardOpen, activeFile, outcome, phoneView } = work;
  const { editorRef } = work;
  // Reached with Tab, which indents in here: say how to get out again.
  const [wayOut, setWayOut] = useState(false);
  const tabbedHere = useRef(false);
  const page =
    lesson.exercise.kind === "web" || lesson.exercise.kind === "react";
  const alone = max === "results";

  return (
    <>
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          alone && "@min-[47.5rem]:hidden",
          phoneView === "result" && !keyboardOpen && "@max-[47.5rem]:hidden",
        )}
      >
        <CodeBar work={work} lesson={lesson} />
        <div
          className="relative min-h-0 flex-1"
          onKeyDownCapture={(event) => {
            if (event.key === "Tab") tabbedHere.current = true;
          }}
          onKeyUp={(event) => {
            if (event.key !== "Tab") return;
            // Only its release: the Tab was pressed before the editor.
            if (!tabbedHere.current) setWayOut(true);
            tabbedHere.current = false;
          }}
          // Not the editor's own notice: a quick way in and out sends none.
          onBlur={() => {
            setWayOut(false);
            tabbedHere.current = false;
          }}
        >
          <p
            role="status"
            className={cn(
              "pointer-events-none absolute right-3 bottom-3 z-10 rounded-lg bg-(--surface) px-3 py-1.5 text-sm font-semibold text-(--text-secondary) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_12%,transparent)]",
              !wayOut && "sr-only",
            )}
          >
            {wayOut ? "Press Esc, then Tab, to leave the editor" : null}
          </p>
          {activeFile ? (
            <CodeEditor
              key={activeFile.path}
              value={activeFile.content}
              onChange={(value) =>
                work.draft.updateFile(activeFile.path, value)
              }
              onUserEdit={work.touchTimer}
              language={languageForPath(activeFile.path)}
              readOnly={Boolean(activeFile.readOnly)}
              label={`Code editor, ${activeFile.path}${activeFile.readOnly ? ", read-only" : ""}`}
              onRun={() => void work.run("visible")}
              onSubmit={() => void work.submit()}
              onFocusChange={work.setEditorFocused}
              errorLine={work.errorLine}
              handleRef={(handle) => {
                editorRef.current = handle;
              }}
            />
          ) : null}
        </div>
        {work.editorFocused && keyboardOpen ? (
          <SymbolBar onInsert={(text) => editorRef.current?.insert(text)} />
        ) : null}
      </div>
      {max || keyboardOpen ? null : (
        <Divider
          quiet
          axis="height"
          value={layout.layout.resultsHeight}
          min={layout.limits.resultsHeight[0]}
          max={layout.limits.resultsHeight[1]}
          label="Resize the code and the results"
          className={`-mb-1.5 ${NOT_ON_PHONE}`}
          onPointerDown={layout.startDrag("height")}
          onKeyDown={layout.dividerKeys("height")}
          onReset={() => layout.resetSize("height")}
        />
      )}
      <div
        className={cn(
          "flex min-h-0 flex-col",
          max === "editor" && "@min-[47.5rem]:h-auto!",
          keyboardOpen && "hidden",
          phoneView === "result"
            ? "@max-[47.5rem]:flex-1"
            : "@max-[47.5rem]:hidden",
          alone
            ? "@min-[47.5rem]:flex-1"
            : "shrink-0 @min-[47.5rem]:h-(--results-h)",
        )}
      >
        <ResultBar work={work} runs={runs} />
        {outcome &&
        (TROUBLE.includes(outcome.kind) ||
          // A submit kept from an earlier visit has no list of tests here.
          (!won && !work.report && !work.running)) ? (
          <OutcomeBar outcome={outcome} onReload={onReload} />
        ) : null}
        <div
          role="region"
          aria-label="Result"
          className={cn(
            "min-h-0 flex-1",
            page ? "" : "overflow-y-auto px-4.5 pt-4 pb-5",
            max === "editor" && "@min-[47.5rem]:hidden",
          )}
        >
          {children}
        </div>
      </div>
    </>
  );
}

function CodeBar({ work, lesson }: { work: Work; lesson: CodingLesson }) {
  const { layout, draft, visibleFiles, activeFile, confirmReset } = work;
  const [sizes, setSizes] = useState(false);
  const { fontSize } = layout.layout;
  const small = `h-9 min-w-9 cursor-pointer rounded-lg border-0 bg-transparent px-1.5 text-sm! font-bold! text-(--text) hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] disabled:cursor-default disabled:opacity-40 ${FOCUS_RING}`;
  return (
    <div className="flex h-13.75 shrink-0 items-center gap-1 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] pr-2.5 pl-4.5 @max-[47.5rem]:pr-1.5 @max-[47.5rem]:pl-3">
      {visibleFiles.length > 1 ? (
        <div
          role="tablist"
          aria-label="Files"
          className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        >
          {visibleFiles.map((file) => (
            <button
              key={file.path}
              type="button"
              role="tab"
              aria-selected={file.path === activeFile?.path}
              onClick={() => work.setActivePath(file.path)}
              className={cn(
                "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border-0 px-2.5 text-[0.9375rem]! font-semibold!",
                FOCUS_RING,
                file.path === activeFile?.path
                  ? "bg-(--selected) text-(--text)"
                  : "bg-transparent text-(--soft) hover:text-(--text)",
              )}
            >
              {file.readOnly ? (
                <Lock size={13} weight="fill" aria-label="read-only" />
              ) : null}
              {file.path}
            </button>
          ))}
        </div>
      ) : (
        <span className="flex min-w-0 items-center gap-2.25 text-[0.9375rem] font-semibold">
          <Code
            size={18}
            weight="bold"
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
          <span className="truncate">{activeFile?.path}</span>
        </span>
      )}
      {confirmReset ? (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <span className="text-sm text-(--text-secondary) @max-[47.5rem]:sr-only">
            Bring back the starting code?
          </span>
          <Button
            variant="danger"
            className="h-9!"
            onClick={() => {
              draft.resetToStarter();
              work.setConfirmReset(false);
            }}
          >
            Start again
          </Button>
          <Button
            variant="quiet"
            className="h-9!"
            onClick={() => work.setConfirmReset(false)}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <>
          <span
            role="status"
            title={
              draft.saveStatus === "offline"
                ? "We could not reach the server. Your code is safe on this device and will be sent later."
                : undefined
            }
            className="ml-2 min-w-0 flex-1 truncate text-[0.8125rem] text-(--soft)"
          >
            {SAVE_WORDS[draft.saveStatus]}
          </span>
          {sizes ? (
            <div
              role="group"
              aria-label="Code text size"
              className="flex shrink-0 items-center"
            >
              <button
                type="button"
                aria-label="Smaller code text"
                disabled={fontSize <= FONT_SIZES.min}
                onClick={() => layout.changeFontSize(-1)}
                className={small}
              >
                A−
              </button>
              <button
                type="button"
                title="Back to the usual size"
                aria-label={`Code text size ${fontSize} pixels. Reset`}
                onClick={layout.resetFontSize}
                className={`${small} tabular-nums`}
              >
                {fontSize}
              </button>
              <button
                type="button"
                aria-label="Larger code text"
                disabled={fontSize >= FONT_SIZES.max}
                onClick={() => layout.changeFontSize(1)}
                className={small}
              >
                A+
              </button>
            </div>
          ) : null}
          <button
            type="button"
            aria-label="Text size"
            title="Text size"
            aria-expanded={sizes}
            onClick={() => setSizes((open) => !open)}
            className={`${ICON_BUTTON} text-(--soft)`}
          >
            <TextAa size={19} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Start the code again"
            title="Start the code again"
            onClick={() => work.setConfirmReset(true)}
            className={`${ICON_BUTTON} text-(--soft)`}
          >
            <ArrowCounterClockwise size={19} aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}

function ResultBar({ work, runs }: { work: Work; runs: ReactNode }) {
  const { resultsTab, consoleLines, setResultsTab } = work;
  // More than the result only while there is more to see.
  const views = [
    ...(work.withTests ? [{ id: "tests" as const, label: "Result" }] : []),
    ...(consoleLines.length > 0 || resultsTab === "console"
      ? [
          {
            id: "console" as const,
            label: consoleLines.length
              ? `Printed (${Math.min(consoleLines.length, 999)})`
              : "Printed",
          },
        ]
      : []),
    ...(resultsTab === "testcase"
      ? [{ id: "testcase" as const, label: "Your own input" }]
      : []),
  ];
  const single = views.length < 2 || work.previewInput !== null;
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2.5 border-y border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_45%,var(--main-surface))] py-2.25 pr-3 pl-4.5 @max-[47.5rem]:border-t-0 @max-[47.5rem]:py-1 @max-[47.5rem]:pl-3",
        single && "@max-[47.5rem]:hidden",
      )}
    >
      {single ? (
        <h2 className="text-[0.9375rem] font-bold">Result</h2>
      ) : (
        <div className="-ml-2 flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]">
          {views.map((view) => (
            <button
              key={view.id}
              type="button"
              aria-pressed={view.id === resultsTab}
              onClick={() => setResultsTab(view.id)}
              className={cn(
                "min-h-11 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-[0.9375rem]! font-bold!",
                FOCUS_RING,
                view.id === resultsTab
                  ? "text-(--text)"
                  : "text-(--soft) hover:text-(--text)",
              )}
            >
              {view.label}
            </button>
          ))}
        </div>
      )}
      <div className={`ml-auto flex items-center gap-2.5 ${NOT_ON_PHONE}`}>
        {runs}
      </div>
    </div>
  );
}
