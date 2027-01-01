import {
  AtomicCodeMirrorEditor,
  type AtomicCodeMirrorEditorHandle,
} from "@atomic-editor/editor";
import "@atomic-editor/editor/styles.css";
import { autocompletion } from "@codemirror/autocomplete";
import {
  EditorView,
  placeholder,
  tooltips,
  ViewPlugin,
  type Rect,
} from "@codemirror/view";
import {
  useEffect,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MutableRefObject,
} from "react";
import {
  createMentionCompletionSource,
  mentionCompletionLoadingExtension,
  mentionCompletionOptionClass,
  renderMentionCompletionAddon,
} from "./mentions";
import { CodingQuestionContext } from "./codingQuestionContext";
import { createDiscussionClipboardExtension } from "./clipboard";
import { DISCUSSION_CODE_LANGUAGES } from "./code-languages";
import {
  createDiscussionEditorCommands,
  type DiscussionEditorCommands,
  type DiscussionFormattingState,
} from "./commands";
import { selectDiscussionAttachment } from "./attachments";
import { createEscapeKeymap, createSubmitKeymap } from "./submitKeymap";
import { createDiscussionDraft, type DiscussionDraft } from "./types";
import "./atomic-editor.css";
import { DISCUSSION_ATTACHMENTS_ENABLED } from "./image-storage";
import type { LocalComposerAttachment } from "../../services/learning-interactions";

const mentionTooltipViewportExtension = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;

    private readonly visualViewport =
      typeof window === "undefined" ? null : window.visualViewport;

    private readonly handleVisualViewportChange = () => {
      this.view.requestMeasure();
    };

    constructor(view: EditorView) {
      this.view = view;
      this.visualViewport?.addEventListener(
        "resize",
        this.handleVisualViewportChange,
      );
      this.visualViewport?.addEventListener(
        "scroll",
        this.handleVisualViewportChange,
      );
    }

    destroy() {
      this.visualViewport?.removeEventListener(
        "resize",
        this.handleVisualViewportChange,
      );
      this.visualViewport?.removeEventListener(
        "scroll",
        this.handleVisualViewportChange,
      );
    }
  },
);

function getMentionTooltipSpace(): Rect {
  const visualViewport = window.visualViewport;
  if (visualViewport) {
    const left = Math.max(0, visualViewport.offsetLeft);
    const top = Math.max(0, visualViewport.offsetTop);
    return {
      left,
      top,
      right: left + visualViewport.width,
      bottom: top + visualViewport.height,
    };
  }

  const documentElement = document.documentElement;
  return {
    left: 0,
    top: 0,
    right: documentElement.clientWidth || window.innerWidth,
    bottom: documentElement.clientHeight || window.innerHeight,
  };
}

export interface DiscussionEditorController extends DiscussionEditorCommands {
  attach(file: File): Promise<{ accepted: boolean; message: string | null }>;
  getMarkdown(): string;
}

export interface DiscussionEditorProps {
  value: DiscussionDraft;
  documentId: string;
  resetToken?: number;
  label: string;
  placeholderText: string;
  invalid?: boolean;
  autoFocus?: boolean;
  autoGrow?: boolean;
  /** The words can be read and copied, not changed. */
  readOnly?: boolean;
  /** Maximum editor height. Numbers are interpreted as CSS pixels. */
  maxHeight?: CSSProperties["maxHeight"];
  className?: string;
  courseId?: string;
  mentionsEnabled?: boolean;
  onChange: (draft: DiscussionDraft) => void;
  onControllerChange?: (controller: DiscussionEditorController | null) => void;
  onFormattingStateChange?: (state: DiscussionFormattingState) => void;
  onAttachmentError?: (message: string | null) => void;
  onAttachmentSelected?: (attachment: LocalComposerAttachment) => void;
  /** True while a chosen file is read, before it is selected or refused. */
  onAttachmentPreparing?: (preparing: boolean) => void;
  /** Takes a refused file itself, in place of `onAttachmentError`. */
  onAttachmentRefused?: (file: File, message: string) => void;
  /** Every file chat takes. Discussions do not: their server refuses them. */
  anyChatFile?: boolean;
  /**
   * Posts from the keyboard: Enter (Shift+Enter for a new line) and
   * Ctrl/⌘+Enter. See `submitKeymap.ts` for when Enter adds a line instead.
   */
  onSubmitShortcut?: () => void;
  /** Escape, once it has no name list to put away. */
  onEscape?: () => void;
}

export function DiscussionEditorImpl({
  value,
  documentId,
  resetToken = 0,
  label,
  placeholderText,
  invalid = false,
  autoFocus = false,
  autoGrow = false,
  readOnly = false,
  maxHeight,
  className = "",
  courseId,
  // This editor is also shared by course/quiz authoring. Mentions are an
  // explicit Learning Space opt-in so those surfaces never trigger lookup UI
  // or autocomplete requests.
  mentionsEnabled = false,
  onChange,
  onControllerChange,
  onFormattingStateChange,
  onAttachmentError,
  onAttachmentSelected,
  onAttachmentPreparing,
  onAttachmentRefused,
  anyChatFile = false,
  onSubmitShortcut,
  onEscape,
}: DiscussionEditorProps) {
  const anyChatFileRef = useLatest(anyChatFile);
  const onSubmitShortcutRef = useLatest(onSubmitShortcut);
  const onEscapeRef = useLatest(onEscape);
  // Whether the keys post at all is fixed for the editor's life; what they
  // post is read when pressed.
  const [submitsFromKeyboard] = useState(() => Boolean(onSubmitShortcut));
  const [takesEscape] = useState(() => Boolean(onEscape));
  const editorStyle =
    maxHeight === undefined
      ? undefined
      : ({
          "--atomic-editor-max-height":
            typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight,
        } as CSSProperties);
  const atomicHandleRef = useRef<AtomicCodeMirrorEditorHandle | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const hadFocusRef = useRef(false);
  const previousResetTokenRef = useRef(resetToken);
  const onChangeRef = useLatest(onChange);
  const onControllerChangeRef = useLatest(onControllerChange);
  const onFormattingStateChangeRef = useLatest(onFormattingStateChange);
  const onAttachmentErrorRef = useLatest(onAttachmentError);
  const onAttachmentSelectedRef = useLatest(onAttachmentSelected);
  const onAttachmentPreparingRef = useLatest(onAttachmentPreparing);
  const onAttachmentRefusedRef = useLatest(onAttachmentRefused);
  const [commands] = useState(() =>
    createDiscussionEditorCommands(() => viewRef.current),
  );
  const controller = useMemo<DiscussionEditorController>(
    () => ({
      ...commands,
      getMarkdown: () => atomicHandleRef.current?.getMarkdown() ?? "",
      attach: async (file) => {
        if (!DISCUSSION_ATTACHMENTS_ENABLED) {
          const message = "Attachments are not available in this deployment.";
          onAttachmentErrorRef.current?.(message);
          return { accepted: false, message };
        }
        onAttachmentPreparingRef.current?.(true);
        try {
          const result = await selectDiscussionAttachment(file, {
            anyChatFile: anyChatFileRef.current,
          });
          if (result.message && onAttachmentRefusedRef.current) {
            onAttachmentRefusedRef.current(file, result.message);
          } else onAttachmentErrorRef.current?.(result.message);
          if (result.accepted && result.attachment) {
            onAttachmentSelectedRef.current?.(result.attachment);
          }
          return result;
        } finally {
          onAttachmentPreparingRef.current?.(false);
        }
      },
    }),
    [
      commands,
      anyChatFileRef,
      onAttachmentErrorRef,
      onAttachmentSelectedRef,
      onAttachmentPreparingRef,
      onAttachmentRefusedRef,
    ],
  );

  const codingAssignmentId = useContext(CodingQuestionContext);
  const mentionExtensions = useMemo(() => {
    if (!courseId || mentionsEnabled === false) return [];

    const tooltipExtensions =
      typeof document !== "undefined" && document.body
        ? [
            tooltips({
              parent: document.body,
              position: "fixed",
              tooltipSpace: getMentionTooltipSpace,
            }),
            mentionTooltipViewportExtension,
          ]
        : [];

    return [
      ...tooltipExtensions,
      autocompletion({
        override: [createMentionCompletionSource(courseId, codingAssignmentId)],
        activateOnTyping: true,
        defaultKeymap: true,
        icons: false,
        optionClass: mentionCompletionOptionClass,
        addToOptions: [
          {
            position: 0,
            render: renderMentionCompletionAddon,
          },
        ],
      }),
      mentionCompletionLoadingExtension,
    ];
  }, [courseId, codingAssignmentId, mentionsEnabled]);

  const extensions = useMemo(
    () => [
      placeholder(placeholderText),
      EditorView.contentAttributes.of({
        "aria-label": label,
        "aria-multiline": "true",
        "aria-invalid": invalid ? "true" : "false",
        autocapitalize: "sentences",
        role: "textbox",
        spellcheck: "true",
      }),
      ...mentionExtensions,
      ...(submitsFromKeyboard
        ? [createSubmitKeymap(() => onSubmitShortcutRef.current?.())]
        : []),
      ...(takesEscape
        ? [createEscapeKeymap(() => onEscapeRef.current?.())]
        : []),
      ...(DISCUSSION_ATTACHMENTS_ENABLED
        ? [
            createDiscussionClipboardExtension({
              onFiles: (files) => {
                void (async () => {
                  for (const file of files) await controller.attach(file);
                })();
              },
            }),
          ]
        : []),
      ViewPlugin.fromClass(
        class {
          constructor(view: EditorView) {
            viewRef.current = view;
            onControllerChangeRef.current?.(controller);
            onFormattingStateChangeRef.current?.(
              controller.getFormattingState(),
            );
          }

          update() {
            onFormattingStateChangeRef.current?.(
              controller.getFormattingState(),
            );
          }

          destroy() {
            viewRef.current = null;
            onControllerChangeRef.current?.(null);
          }
        },
      ),
    ],
    [
      controller,
      invalid,
      label,
      mentionExtensions,
      onControllerChangeRef,
      onEscapeRef,
      onFormattingStateChangeRef,
      onSubmitShortcutRef,
      placeholderText,
      submitsFromKeyboard,
      takesEscape,
    ],
  );

  useEffect(() => {
    const content = atomicHandleRef.current?.getContentDOM();
    if (!content) return;
    content.setAttribute("aria-label", label);
    content.setAttribute("aria-invalid", invalid ? "true" : "false");
  }, [invalid, label]);

  useEffect(() => {
    if (previousResetTokenRef.current === resetToken) return;
    previousResetTokenRef.current = resetToken;

    const view = viewRef.current;
    if (!view || view.state.doc.length === 0) return;

    view.dispatch({
      changes: {
        from: 0,
        to: view.state.doc.length,
        insert: "",
      },
    });
  }, [resetToken]);

  useEffect(() => {
    const callback = onControllerChangeRef.current;
    callback?.(controller);
    return () => callback?.(null);
  }, [controller, onControllerChangeRef]);

  // Text put in from outside (a refused reply) comes as a new editor in the
  // old one's place: whoever was writing in that one goes on in this one.
  // Asked while the old one still stands, which gives up its focus as it goes.
  useLayoutEffect(() => {
    hadFocusRef.current = viewRef.current?.hasFocus ?? false;
  }, [documentId]);
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !hadFocusRef.current) return;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.focus();
  }, [documentId]);

  useEffect(() => {
    if (!autoFocus) return undefined;
    const takeCursor = () => {
      // A reopened composer rebuilds the editor from the saved draft, and a
      // new editor state starts with the cursor at 0; put it after the text.
      const view = viewRef.current;
      if (view && !view.hasFocus) {
        view.dispatch({ selection: { anchor: view.state.doc.length } });
      }
      atomicHandleRef.current?.focus();
    };
    // At once: letters typed right after the press run before any timer, and
    // went to the page and its one-letter shortcuts.
    takeCursor();
    // And once more, for a menu that takes the focus back as it closes.
    const timer = window.setTimeout(takeCursor, 0);
    return () => window.clearTimeout(timer);
  }, [autoFocus, documentId]);

  return (
    <div
      data-discussion-atomic-editor
      data-auto-grow={autoGrow || undefined}
      className={`learning-discussion-atomic-editor min-h-0 w-full ${className}`}
      style={editorStyle}
    >
      <AtomicCodeMirrorEditor
        documentId={documentId}
        markdownSource={value.markdown}
        editorHandleRef={atomicHandleRef}
        codeLanguages={DISCUSSION_CODE_LANGUAGES}
        extensions={extensions}
        readOnly={readOnly}
        onMarkdownChange={(markdown) =>
          onChangeRef.current(createDiscussionDraft(markdown))
        }
      />
    </div>
  );
}

function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}
