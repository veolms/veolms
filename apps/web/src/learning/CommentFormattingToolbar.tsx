import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CodeBlockIcon as CodeBlock } from "@phosphor-icons/react/CodeBlock";
import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { HighlighterIcon as Highlighter } from "@phosphor-icons/react/Highlighter";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { ListBulletsIcon as ListBullets } from "@phosphor-icons/react/ListBullets";
import { ListNumbersIcon as ListNumbers } from "@phosphor-icons/react/ListNumbers";
import { QuotesIcon as Quotes } from "@phosphor-icons/react/Quotes";
import { TextHTwoIcon as TextHTwo } from "@phosphor-icons/react/TextHTwo";
import { TextHThreeIcon as TextHThree } from "@phosphor-icons/react/TextHThree";
import { TextStrikethroughIcon as TextStrikethrough } from "@phosphor-icons/react/TextStrikethrough";
import { PaperclipIcon as Paperclip } from "@phosphor-icons/react/Paperclip";
import { TextBIcon as TextB } from "@phosphor-icons/react/TextB";
import { TextItalicIcon as TextItalic } from "@phosphor-icons/react/TextItalic";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { DiscussionEditorController } from "./discussion-editor/DiscussionEditor";
import type { DiscussionFormattingState } from "./discussion-editor/commands";
import { DISCUSSION_ATTACHMENTS_ENABLED } from "./discussion-editor/image-storage";
import { CommentEmojiPicker } from "./CommentEmojiPicker";

interface CommentFormattingToolbarProps {
  /**
   * `null` while the editor is not in place yet. The buttons are shown all
   * the same, so the toolbar does not appear late; pressing one then asks
   * for the editor instead of formatting.
   */
  editor: DiscussionEditorController | null;
  formattingState: DiscussionFormattingState;
  attachmentsEnabled?: boolean;
  onEditorNeeded?: () => void;
  /** The line between the profile picture before the toolbar and its
   * first button; off where no picture comes first. */
  leadingDivider?: boolean;
  /** The tools always shown, with no arrow to fold them away (a form
   * with room for them, such as Help and feedback). */
  toolsAlwaysOpen?: boolean;
  /**
   * The tools a long text needs besides a comment's: headings, lists,
   * quotes and strikethrough (a reading lesson's text).
   */
  documentTools?: boolean;
  /** What the toolbar is named to assistive technology. */
  ariaLabel?: string;
  /** 44px buttons, for a finger (the phone's quiz editor). */
  touch?: boolean;
}

export function hasCommentToolbarOverflow(
  scrollWidth: number,
  clientWidth: number,
) {
  return scrollWidth > clientWidth + 1;
}

export function CommentFormattingToolbar({
  editor,
  formattingState,
  attachmentsEnabled = true,
  onEditorNeeded,
  leadingDivider = true,
  toolsAlwaysOpen = false,
  documentTools = false,
  ariaLabel = "Comment formatting",
  touch = false,
}: CommentFormattingToolbarProps) {
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const scrollportRef = useRef<HTMLDivElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);

  const withEditor =
    (action: (ready: DiscussionEditorController) => void) => () => {
      if (editor) action(editor);
      else onEditorNeeded?.();
    };

  const openLinkEditor = () => {
    setLinkUrl(formattingState.linkUrl);
    setLinkOpen(true);
  };

  /** Shows the link box over the toolbar, and keeps it there on a scroll. */
  const placeLinkBox = useCallback((box: HTMLDivElement | null) => {
    const toolbar = box?.parentElement;
    if (!box || !toolbar) return;
    // Safari before 17 has no top layer: the box covers the toolbar instead,
    // the one place there that nothing cuts off.
    if (!("showPopover" in HTMLElement.prototype)) {
      box.style.cssText = "position:absolute;inset:0;width:auto;z-index:1";
      box.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
    box.showPopover();
    const place = () => {
      const bar = toolbar.getBoundingClientRect();
      const above = bar.top - box.offsetHeight - 12;
      box.style.left = `${Math.max(8, Math.min(bar.left, window.innerWidth - box.offsetWidth - 8))}px`;
      box.style.top = `${above >= 8 ? above : bar.bottom + 12}px`;
    };
    place();
    box.querySelector("input")?.focus({ preventScroll: true });
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, []);

  const applyLink = () => {
    const href = normalizeLink(linkUrl);
    if (!href) editor?.removeLink();
    else editor?.applyLink(href);
    setLinkOpen(false);
    editor?.focus();
  };

  const removeLink = () => {
    editor?.removeLink();
    setLinkOpen(false);
    editor?.focus();
  };

  const handleAttachment = async (event: ChangeEvent<HTMLInputElement>) => {
    const [file] = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!file) return;
    await editor?.attach(file);
  };

  useEffect(() => {
    const scrollport = scrollportRef.current;
    if (!scrollport) return;

    const updateOverflow = () => {
      setHasHorizontalOverflow(
        hasCommentToolbarOverflow(
          scrollport.scrollWidth,
          scrollport.clientWidth,
        ),
      );
    };

    updateOverflow();
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateOverflow);
    resizeObserver?.observe(scrollport);
    window.addEventListener("resize", updateOverflow);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateOverflow);
    };
  }, []);

  const [toolsOpenByUser, setToolsOpen] = useState(false);
  const toolsOpen = toolsAlwaysOpen || toolsOpenByUser;
  const toolsSwipeRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const startToolsSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") return;
    // Open, the tools scroll sideways themselves.
    if (
      toolsOpen &&
      (event.target as Element).closest("[data-comment-toolbar-tools]")
    )
      return;
    toolsSwipeRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };
  const finishToolsSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const swipe = toolsSwipeRef.current;
    toolsSwipeRef.current = null;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    if (Math.abs(dx) < 36 || Math.abs(dy) > Math.abs(dx)) return;
    setToolsOpen(dx > 0);
  };
  const cancelToolsSwipe = () => {
    toolsSwipeRef.current = null;
  };

  return (
    <div
      data-comment-formatting-toolbar
      className="relative -my-2.5 flex min-w-0 flex-1 basis-0 self-stretch items-center overflow-hidden"
      onPointerDown={startToolsSwipe}
      onPointerUp={finishToolsSwipe}
      onPointerCancel={cancelToolsSwipe}
    >
      {linkOpen && (
        // Not a form: Help and feedback is one already, and a form inside a
        // form reloads the page, which loses the message.
        <div
          ref={placeLinkBox}
          role="group"
          // In the browser's top layer: the toolbar and the box it is in
          // both cut off what reaches past them.
          popover="manual"
          aria-label="Edit link"
          className="fixed inset-auto m-0 flex w-[min(22rem,calc(100vw-1rem))] border-0 items-center gap-1.5 rounded-xl bg-(--surface-elevated,var(--surface)) p-2 shadow-[0_16px_44px_rgba(0,0,0,0.34),0_0_0_1px_color-mix(in_srgb,var(--text)_12%,transparent)]"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            setLinkOpen(false);
            editor?.focus();
          }}
        >
          <input
            type="text"
            inputMode="url"
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              applyLink();
            }}
            aria-label="Link URL"
            value={linkUrl}
            placeholder="https://example.com"
            className="h-9 min-w-0 flex-1 rounded-lg bg-[color-mix(in_srgb,var(--canvas)_72%,transparent)] px-3 text-sm text-(--text) outline-none shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent)] placeholder:text-(--muted) focus-visible:shadow-[inset_0_0_0_2px_var(--accent)]"
            onChange={(event) => setLinkUrl(event.target.value)}
          />
          {formattingState.link && (
            <button
              type="button"
              className="h-9 rounded-lg px-2.5 text-xs font-medium text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
              onClick={removeLink}
            >
              Remove
            </button>
          )}
          <button
            type="button"
            onClick={applyLink}
            className="h-9 rounded-lg bg-(--accent) px-3 text-xs font-semibold text-(--on-accent) transition-colors hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
          >
            Apply
          </button>
        </div>
      )}

      {leadingDivider ? (
        <span
          data-comment-toolbar-separator="leading"
          aria-hidden="true"
          className="h-6 w-px shrink-0 bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
        />
      ) : null}

      {/* The tools wait behind this arrow: it, or a sideways swipe on the
          toolbar, opens and closes them. */}
      {toolsAlwaysOpen ? null : (
        <button
          type="button"
          aria-label={toolsOpen ? "Hide formatting" : "Show formatting"}
          title={toolsOpen ? "Hide formatting" : "Show formatting"}
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen((open) => !open)}
          className="relative tap-area ml-0.5 grid size-8 shrink-0 place-items-center rounded-md text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
        >
          <CaretRight
            size={15}
            weight="bold"
            aria-hidden="true"
            className={`transition-transform duration-200 ${toolsOpen ? "rotate-180" : ""}`}
          />
        </button>
      )}

      <div
        data-comment-toolbar-tools
        inert={!toolsOpen || undefined}
        // The row keeps their room; folded, the tools fade back towards
        // the arrow, and they come out from it.
        className={`flex h-full min-w-0 flex-1 transition-[opacity,translate] duration-200 ease-out ${
          toolsOpen
            ? "translate-x-0 opacity-100"
            : "pointer-events-none -translate-x-3 opacity-0"
        }`}
      >
        <div className="flex h-full min-w-0 overflow-hidden">
          <div
            ref={scrollportRef}
            data-base-ui-swipe-ignore=""
            data-learning-swipe-ignore=""
            role="toolbar"
            aria-label={ariaLabel}
            className="learning-comment-formatting-scrollport swiper-no-swiping flex h-full min-w-0 flex-1 touch-pan-x items-center gap-0.5 overflow-x-auto overscroll-x-contain"
          >
            <ToolbarButton
              touch={touch}
              label="Undo"
              mobileOnly
              disabled={!formattingState.canUndo}
              onClick={withEditor((ready) => ready.undo())}
            >
              <ArrowCounterClockwise size={17} />
            </ToolbarButton>
            <ToolbarButton
              touch={touch}
              label="Redo"
              mobileOnly
              disabled={!formattingState.canRedo}
              onClick={withEditor((ready) => ready.redo())}
            >
              <ArrowClockwise size={17} />
            </ToolbarButton>
            <ToolbarButton
              touch={touch}
              label="Highlight"
              active={formattingState.highlight}
              onClick={withEditor((ready) => ready.toggleHighlight())}
            >
              <Highlighter size={17} />
            </ToolbarButton>
            <ToolbarButton
              touch={touch}
              label="Add or edit link"
              active={formattingState.link}
              onClick={withEditor(openLinkEditor)}
            >
              <LinkSimple size={17} />
            </ToolbarButton>
            {attachmentsEnabled && DISCUSSION_ATTACHMENTS_ENABLED && (
              <ToolbarButton
                touch={touch}
                label="Attach file"
                onClick={withEditor(() => attachmentInputRef.current?.click())}
              >
                <Paperclip size={17} />
              </ToolbarButton>
            )}
            <ToolbarButton
              touch={touch}
              label="Bold"
              active={formattingState.bold}
              onClick={withEditor((ready) => ready.toggleBold())}
            >
              <TextB size={17} weight="bold" />
            </ToolbarButton>
            <ToolbarButton
              touch={touch}
              label="Italic"
              active={formattingState.italic}
              onClick={withEditor((ready) => ready.toggleItalic())}
            >
              <TextItalic size={17} />
            </ToolbarButton>
            {documentTools ? (
              <>
                <ToolbarButton
                  touch={touch}
                  label="Strikethrough"
                  onClick={withEditor((ready) => ready.toggleStrikethrough())}
                >
                  <TextStrikethrough size={17} />
                </ToolbarButton>
                <ToolbarButton
                  touch={touch}
                  label="Heading"
                  onClick={withEditor((ready) => ready.toggleHeading(2))}
                >
                  <TextHTwo size={17} />
                </ToolbarButton>
                <ToolbarButton
                  touch={touch}
                  label="Subheading"
                  onClick={withEditor((ready) => ready.toggleHeading(3))}
                >
                  <TextHThree size={17} />
                </ToolbarButton>
                <ToolbarButton
                  touch={touch}
                  label="Bulleted list"
                  onClick={withEditor((ready) => ready.toggleBulletList())}
                >
                  <ListBullets size={17} />
                </ToolbarButton>
                <ToolbarButton
                  touch={touch}
                  label="Numbered list"
                  onClick={withEditor((ready) => ready.toggleOrderedList())}
                >
                  <ListNumbers size={17} />
                </ToolbarButton>
                <ToolbarButton
                  touch={touch}
                  label="Quote"
                  onClick={withEditor((ready) => ready.toggleBlockquote())}
                >
                  <Quotes size={17} />
                </ToolbarButton>
              </>
            ) : (
              <CommentEmojiPicker
                editor={editor}
                onEditorNeeded={onEditorNeeded}
                touch={touch}
              />
            )}
            <ToolbarButton
              touch={touch}
              label="Inline code"
              active={formattingState.code}
              onClick={withEditor((ready) => ready.toggleInlineCode())}
            >
              <Code size={17} />
            </ToolbarButton>
            <ToolbarButton
              touch={touch}
              label="Code block"
              active={formattingState.codeBlock}
              onClick={withEditor((ready) => ready.toggleCodeBlock())}
            >
              <CodeBlock size={17} />
            </ToolbarButton>
          </div>
        </div>
      </div>

      {toolsOpen && hasHorizontalOverflow && (
        <span
          data-comment-toolbar-separator="trailing"
          aria-hidden="true"
          className="h-6 w-px shrink-0 bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
        />
      )}

      {attachmentsEnabled && DISCUSSION_ATTACHMENTS_ENABLED && (
        <input
          ref={attachmentInputRef}
          type="file"
          accept="image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.json"
          aria-label="Choose image, video, document, or code file"
          className="sr-only"
          onChange={handleAttachment}
        />
      )}
    </div>
  );
}

interface ToolbarButtonProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  mobileOnly?: boolean;
  touch?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function ToolbarButton({
  label,
  active = false,
  disabled = false,
  mobileOnly = false,
  touch = false,
  onClick,
  children,
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      className={`${touch ? "size-11" : "size-8"} shrink-0 place-items-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-35 ${mobileOnly ? "grid sm:hidden" : "grid"} ${active ? "bg-(--accent-soft) text-(--accent-ink,var(--accent))" : "text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function normalizeLink(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^(https?:|mailto:|tel:|\/|#)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
