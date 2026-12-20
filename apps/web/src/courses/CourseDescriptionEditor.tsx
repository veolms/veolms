import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useRef, useState } from "react";
import { CommentFormattingToolbar } from "../learning/CommentFormattingToolbar";
import {
  DiscussionEditor,
  type DiscussionEditorController,
} from "../learning/discussion-editor/DiscussionEditor";
import type { DiscussionFormattingState } from "../learning/discussion-editor/commands";
import {
  createDiscussionDraft,
  type DiscussionDraft,
} from "../learning/discussion-editor/types";

export interface CourseDescriptionEditorProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  label?: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  /** Headings, lists and quotes on the toolbar, always shown (a reading). */
  documentTools?: boolean;
  /** The editor's least height, as a Tailwind class. */
  minHeightClassName?: string;
  /** What the counter counts: characters against the limit, or words. */
  counter?: "characters" | "words";
  /**
   * The Edit lesson page's look: the formatting tools always shown, in a
   * strip above the text (no arrow to open them), a field's colours, and a
   * box that grows with its text. Off: today's look, tools at the bottom.
   */
  toolsOnTop?: boolean;
  /**
   * Fill the space it is given (the Edit lesson page's Description part):
   * the box takes its parent's full height and still grows with its text.
   */
  fill?: boolean;
}

const EMPTY_FORMATTING_STATE: DiscussionFormattingState = {
  bold: false,
  italic: false,
  highlight: false,
  link: false,
  code: false,
  codeBlock: false,
  canUndo: false,
  canRedo: false,
  linkUrl: "",
};

export function CourseDescriptionEditor({
  value,
  onChange,
  id = "course-description",
  label = "Course Description",
  placeholder = "Add a detailed description...",
  maxLength = 1500,
  disabled = false,
  documentTools = false,
  minHeightClassName = "min-h-[140px]",
  counter = "characters",
  toolsOnTop = false,
  fill = false,
}: CourseDescriptionEditorProps) {
  const [draft, setDraft] = useState(() => createDiscussionDraft(value));
  const [controller, setController] =
    useState<DiscussionEditorController | null>(null);
  const [formattingState, setFormattingState] =
    useState<DiscussionFormattingState>(EMPTY_FORMATTING_STATE);

  const containerRef = useRef<HTMLDivElement>(null);
  const lastReportedValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const isOverLimit = value.length > maxLength;

  // External synchronization:
  // When parent `value` changes from outside (e.g. server hydration, course/lesson
  // switch, or rollback on failed save), it becomes the draft during render,
  // not in an effect: the editor reads its text only when it mounts, and it
  // can mount in the same commit as that value (the editor loads lazily) and
  // then, in development, be rebuilt by StrictMode from what that render
  // gave it. An editor that is already open is updated in place below.
  const [renderedValue, setRenderedValue] = useState(value);
  if (value !== renderedValue) {
    setRenderedValue(value);
    if (value !== draft.markdown) setDraft(createDiscussionDraft(value));
  }

  useEffect(() => {
    if (value === lastReportedValueRef.current) return;
    lastReportedValueRef.current = value;

    const contentEl =
      containerRef.current?.querySelector<HTMLElement>(".cm-content");
    if (contentEl) {
      const view = EditorView.findFromDOM(contentEl);
      if (view && view.state.doc.toString() !== value) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: value },
        });
      }
    }
  }, [value]);

  const handleDraftChange = useCallback((nextDraft: DiscussionDraft) => {
    setDraft(nextDraft);
    lastReportedValueRef.current = nextDraft.markdown;
    onChangeRef.current(nextDraft.markdown);
  }, []);

  const toolbar = (
    <div
      data-comment-toolbar
      className={
        toolsOnTop
          ? "flex shrink-0 items-center justify-between gap-1.5 border-b border-(--le-field-line) bg-(--le-strip) px-2.5 py-2 sm:gap-2 sm:px-3"
          : "flex shrink-0 items-center justify-between gap-1.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--text)_3%,transparent)] px-2.5 py-2 sm:gap-2 sm:px-3"
      }
    >
      {/* On top, the strip is drawn at once, so the text does not move
          down when the editor is in place. */}
      {(controller || toolsOnTop) && (
        <CommentFormattingToolbar
          editor={controller}
          formattingState={formattingState}
          attachmentsEnabled={false}
          documentTools={documentTools}
          toolsAlwaysOpen={documentTools || toolsOnTop}
          leadingDivider={!documentTools && !toolsOnTop}
          ariaLabel={documentTools ? "Reading formatting" : undefined}
        />
      )}
      <div
        className={`shrink-0 pl-2 text-[calc(0.76rem*var(--le-scale,1))] font-medium transition-colors ${
          isOverLimit ? "text-(--danger)" : "text-(--muted)"
        }`}
        aria-live="polite"
      >
        {counter === "words"
          ? `${countWords(value).toLocaleString()} ${countWords(value) === 1 ? "word" : "words"}`
          : `${value.length} / ${maxLength}`}
      </div>
    </div>
  );

  return (
    <div
      ref={containerRef}
      id={id}
      data-testid={id}
      data-course-description-editor={id}
      data-base-ui-swipe-ignore=""
      data-tab-swipe-ignore=""
      className={`learning-comment-editor relative isolate flex flex-col overflow-hidden ${fill ? "flex-1" : ""} rounded-[10px] border transition-[border-color,box-shadow] duration-150 focus-within:border-(--accent) ${
        toolsOnTop
          ? `bg-(--le-field) focus-within:shadow-[0_0_0_3px_var(--accent-shadow)] ${
              isOverLimit
                ? ""
                : "border-(--le-field-line) hover:border-(--le-field-line-hover)"
            }`
          : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] shadow-[0_1px_0_color-mix(in_srgb,var(--text)_6%,transparent)] focus-within:shadow-[0_0_0_2px_color-mix(in_srgb,var(--accent)_14%,transparent)]"
      } ${
        disabled ? "cursor-not-allowed opacity-60 pointer-events-none" : ""
      } ${
        isOverLimit
          ? "border-(--danger) focus-within:border-(--danger) focus-within:shadow-[0_0_0_2px_color-mix(in_srgb,var(--danger)_42%,transparent)]"
          : ""
      }`}
    >
      {toolsOnTop ? toolbar : null}
      {/* Filling the part, the box has room below the text: a press there
          puts the cursor in the text, and long text grows the box (no
          inner scroll), so the part itself scrolls. */}
      <div
        className={`relative flex-1 ${
          fill
            ? "flex cursor-text flex-col [--atomic-editor-max-height:none]"
            : ""
        } ${minHeightClassName}`}
        onMouseDown={
          fill
            ? (event) => {
                if (
                  disabled ||
                  (event.target as HTMLElement).closest(".cm-content")
                )
                  return;
                event.preventDefault();
                controller?.focus();
              }
            : undefined
        }
      >
        <DiscussionEditor
          documentId={id}
          value={draft}
          label={label}
          placeholderText={placeholder}
          invalid={isOverLimit}
          className={`${minHeightClassName} ${fill ? "flex-1" : ""}`}
          onChange={handleDraftChange}
          onControllerChange={setController}
          onFormattingStateChange={setFormattingState}
        />
      </div>

      {toolsOnTop ? null : toolbar}
    </div>
  );
}

function countWords(text: string): number {
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}

export interface LessonDescriptionEditorProps extends Omit<
  CourseDescriptionEditorProps,
  "id"
> {
  id: string;
}

/** Pre-configured adapter for Curriculum Lesson editing with unique documentId. */
export function LessonDescriptionEditor({
  id,
  label = "Lesson Description",
  placeholder = "Add a detailed description of what students will learn in this lesson...",
  ...props
}: LessonDescriptionEditorProps) {
  return (
    <CourseDescriptionEditor
      id={id}
      label={label}
      placeholder={placeholder}
      {...props}
    />
  );
}
