import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { BookOpenText } from "@phosphor-icons/react/BookOpenText";
import { holdPageReload } from "../../lib/chunk-reload";
import { cn } from "../../lib/utils";
import { DiscussionMarkdown } from "../discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../discussion-editor/types";
import type { DiscussionContent } from "../discussion-editor/types";
import { LESSON_READING_SCROLL_ATTRIBUTE } from "./useLessonPlayerMinimizeGesture";
import { useReadingFontScale } from "./readingFontScale";
import {
  parseLessonMediaReading,
  parseLessonPdfReading,
} from "../lessonWithoutVideo";
import { LessonPdfReading } from "./LessonPdfReading";
import { LessonMediaStage, type RefusedPrompts } from "./LessonMediaStage";

/**
 * What the player's shell wears while it holds a reading, in place of the
 * black of a video: the theme's darkest ground with some of the accent in
 * it at the top, fading down to a deeper shade of the same ground. Both ends
 * are made from the theme's own colours, so it follows the palette, by day
 * as well.
 */
export const lessonReadingShellClasses =
  "bg-[linear-gradient(165deg,color-mix(in_srgb,var(--accent)_12%,var(--canvas)),color-mix(in_srgb,var(--canvas)_82%,black)_78%)]! [:root[data-theme=light]_&]:bg-[linear-gradient(165deg,color-mix(in_srgb,var(--accent)_10%,var(--canvas)),var(--canvas)_78%)]!";

/**
 * A reading lesson, in the place a video lesson's video takes. The text is
 * the lesson's description (a lesson has no other field for it), written in
 * the same Markdown the description card shows.
 *
 * The player keeps a video's shape (or whatever height it has been dragged
 * to), so a text longer than that scrolls inside it. The player's host
 * sends the wheel to the page behind it, and makes an exception for this
 * box while it has further to scroll (see `PersistentLearningPlayerHost`).
 */
/**
 * How the full player last showed its reading: its size and how far it was
 * scrolled. The mini player draws the same picture, scaled down, as a video
 * keeps its frame when it is minimized.
 */
const readingFrame = { width: 640, height: 360, scrollTop: 0 };

/** The full player's picture of its reading, for the minimize request. */
export function getLessonReadingFrame() {
  return { frameWidth: readingFrame.width, scrollTop: readingFrame.scrollTop };
}

export function LessonReadingStage({
  article,
  minimizeControl,
  clearBottom = false,
  initialScrollTop = 0,
  controlsHidden = false,
  onTap,
  picture = false,
  lessonTitle,
  courseTitle,
  refusedPrompts,
}: {
  article: string;
  /** For a picture the viewer is refused; see `LessonMediaStage`. */
  refusedPrompts?: RefusedPrompts;
  /** The mini player's still of it: an audio file does not play there. */
  picture?: boolean;
  /** Named on an audio lesson's stage and the device's media controls. */
  lessonTitle?: string;
  courseTitle?: string;
  /**
   * The minimize button. It stands at the start of the reading, in the
   * label's row, and scrolls away with the text.
   */
  minimizeControl?: ReactNode;
  /** Leave room for the row of controls along the bottom. */
  clearBottom?: boolean;
  /** Where the text starts (the miniature shows the full player's place). */
  initialScrollTop?: number;
  /** A tap on the text has put the controls away, this one's minimize too. */
  controlsHidden?: boolean;
  /**
   * A tap on the text, as on a video: it shows or hides the controls. Only
   * a finger or a pen taps; with a mouse the controls follow the pointer
   * in and out instead (see `LessonVideoPlayer`). A tap on a link in the
   * text, or the end of a drag that selected some of it, is not one.
   */
  onTap?: () => void;
}) {
  // An open lesson: the page is not reloaded under it (chunk-reload.ts).
  useEffect(() => holdPageReload(), []);
  const pdfReading = useMemo(() => parseLessonPdfReading(article), [article]);
  const mediaReading = useMemo(
    () => parseLessonMediaReading(article),
    [article],
  );
  const content = useMemo(
    () => createDiscussionDraft(pdfReading || mediaReading ? "" : article),
    [article, pdfReading, mediaReading],
  );
  const [fontScale] = useReadingFontScale();
  // A reading's text, from its description or from its Markdown or text
  // file. `zoom` is the learner's text size (see below).
  const renderReadingText = (reading: DiscussionContent) => (
    <div style={fontScale === 1 ? undefined : { zoom: fontScale }}>
      <DiscussionMarkdown
        content={reading}
        label="Lesson reading"
        preserveSoftBreaks
        className="max-w-none! wrap-anywhere [&>:first-child]:mt-0"
      />
    </div>
  );
  // At the top of the text a finger moving down has nothing to scroll: the
  // browser is left only the upward swipes there, and the downward one goes
  // to the player, which puts the reading away like a video.
  const [atTop, setAtTop] = useState(initialScrollTop <= 0);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // The full player's reading (the one with the minimize button) keeps the
  // frame up to date for the miniature.
  const recordsFrame = Boolean(minimizeControl);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    if (initialScrollTop > 0) scroller.scrollTop = initialScrollTop;
    if (!recordsFrame || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const record = () => {
      if (scroller.clientWidth <= 0) return;
      readingFrame.width = scroller.offsetWidth;
      readingFrame.height = scroller.offsetHeight;
    };
    record();
    const sizes = new ResizeObserver(record);
    sizes.observe(scroller);
    return () => sizes.disconnect();
  }, [initialScrollTop, recordsFrame]);

  if (mediaReading) {
    // An audio or image lesson fills the stage as a video does, with the
    // minimize button in its corner; it is not scrolled like a text.
    return (
      <div
        className="absolute inset-y-0 right-[var(--lesson-reading-panel-width,0px)] left-0 overflow-hidden"
        data-lesson-media-stage={mediaReading.kind}
        onClick={
          onTap
            ? (event) => {
                const target = event.target;
                if (
                  target instanceof Element &&
                  target.closest("a, button, input, textarea, select")
                ) {
                  return;
                }
                const { pointerType } = event.nativeEvent as PointerEvent;
                const byMouse = pointerType
                  ? pointerType === "mouse"
                  : window.matchMedia("(hover: hover) and (pointer: fine)")
                      .matches;
                if (byMouse) return;
                onTap();
              }
            : undefined
        }
      >
        <LessonMediaStage
          kind={mediaReading.kind}
          courseId={mediaReading.courseId}
          lessonId={mediaReading.lessonId}
          lessonTitle={lessonTitle}
          courseTitle={courseTitle}
          picture={picture}
          refusedPrompts={refusedPrompts}
        />
        {minimizeControl ? (
          <div
            className={cn(
              "absolute top-0 left-0 z-10 transition-opacity duration-200",
              controlsHidden && "invisible opacity-0",
              "[[data-learning-player-window-motion]_&]:invisible [[data-learning-player-restore-phase]_&]:invisible",
            )}
            aria-hidden={controlsHidden ? true : undefined}
            inert={controlsHidden ? true : undefined}
          >
            {minimizeControl}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        // The same side margins at every width, so the text starts under the
        // minimize arrow on a laptop as it does on a phone.
        "absolute inset-y-0 right-[var(--lesson-reading-panel-width,0px)] left-0 overflow-y-auto border-b border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-5 py-6 [scrollbar-width:thin]",
        minimizeControl && "pt-2",
        minimizeControl && atTop ? "touch-pan-down" : "touch-pan-y",
        // A phone turned sideways in full screen: the lines would run the
        // whole long side, so the text keeps well in from both edges.
        "pointer-coarse:landscape:[:fullscreen_&]:px-[max(4rem,calc(env(safe-area-inset-left)+1.25rem))]",
        // The control row: 42px buttons 10px up from the edge, and a gap.
        clearBottom && "pb-16",
      )}
      {...{ [LESSON_READING_SCROLL_ATTRIBUTE]: "" }}
      ref={scrollerRef}
      onClick={
        onTap
          ? (event) => {
              const target = event.target;
              if (
                target instanceof Element &&
                target.closest("a, button, input, textarea, select, summary")
              ) {
                return;
              }
              if (!window.getSelection()?.isCollapsed) return;
              // A browser that does not say what clicked is asked whether
              // it has a mouse at all.
              const { pointerType } = event.nativeEvent as PointerEvent;
              const byMouse = pointerType
                ? pointerType === "mouse"
                : window.matchMedia("(hover: hover) and (pointer: fine)")
                    .matches;
              if (byMouse) return;
              onTap();
            }
          : undefined
      }
      onScroll={(event) => {
        const { scrollTop } = event.currentTarget;
        setAtTop(scrollTop <= 0);
        if (recordsFrame) readingFrame.scrollTop = scrollTop;
      }}
    >
      {/* Centred over the text. With the minimize button, the label stands
          in the button's row (36px tall); full screen and upright, it sits
          just right of the button instead. */}
      <div
        className={cn(
          "relative mb-2 flex items-center justify-center",
          minimizeControl &&
            "mb-1 h-9 portrait:[:fullscreen_&]:justify-start portrait:[:fullscreen_&]:pl-8",
        )}
      >
        {minimizeControl ? (
          // The control places itself 8px in from its box's corner; this box
          // puts it 8px from the reading's edge, where the arrow lines up
          // with the text under it.
          // While the window moves (minimizing, turning back, expanding)
          // the text travels with it and the button is hidden, as a
          // playing video's controls are.
          <div
            className={cn(
              "absolute -top-2 -left-5 transition-opacity duration-200",
              controlsHidden && "invisible opacity-0",
              "[[data-learning-player-window-motion]_&]:invisible [[data-learning-player-restore-phase]_&]:invisible [[data-lesson-reading-moving]_&]:invisible",
            )}
            aria-hidden={controlsHidden ? true : undefined}
            inert={controlsHidden ? true : undefined}
          >
            {minimizeControl}
          </div>
        ) : null}
        <p className="m-0 flex items-center gap-2 text-base font-semibold text-(--muted) capitalize sm:text-[17px]">
          <BookOpenText size={18} weight="bold" aria-hidden="true" />
          Reading
        </p>
      </div>
      {/* The learner's text size. `zoom` grows everything in the text
          together (headings, code, lists), which their own fixed sizes
          would not do for a larger font size alone, and the lines wrap at
          the new size. */}
      {pdfReading ? (
        // A reading whose text is a file: a PDF's pages, drawn by the page,
        // or a Markdown or text file, shown as any reading's text is.
        <LessonPdfReading
          courseId={pdfReading.courseId}
          lessonId={pdfReading.lessonId}
          renderText={(text) => renderReadingText(createDiscussionDraft(text))}
        />
      ) : (
        renderReadingText(content)
      )}
    </div>
  );
}

/** Widths of the placeholder's lines: a heading, then a paragraph. */
const PLACEHOLDER_LINES = ["w-2/5", "w-full", "w-11/12", "w-full", "w-3/4"];

/**
 * A reading lesson whose text is on its way: the reading's label and a few
 * lines of text to come, where the text will stand. A reading used to wait
 * behind the video loader on black, so it looked like a video at first.
 */
export function LessonReadingPlaceholder({
  compact = false,
}: {
  /** The mini player: lines only, no label. */
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden",
        compact ? "px-3 py-3" : "px-5 py-6",
      )}
      aria-hidden="true"
    >
      {compact ? null : (
        <p className="m-0 mb-4 flex items-center justify-center gap-2 text-base font-semibold text-(--muted) sm:text-[17px]">
          <BookOpenText size={18} weight="bold" aria-hidden="true" />
          Reading
        </p>
      )}
      <div
        className={cn(
          "mx-auto flex max-w-3xl animate-pulse flex-col",
          compact ? "gap-1.5" : "gap-3",
        )}
      >
        {PLACEHOLDER_LINES.map((width, index) => (
          <span
            key={width + String(index)}
            className={cn(
              "block rounded-full bg-[color-mix(in_srgb,var(--text)_12%,transparent)]",
              compact ? "h-1.5" : index === 0 ? "mb-2 h-5" : "h-3",
              width,
            )}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The reading in the mini player: the full player's picture of it (the same
 * line breaks, scrolled to the same place) scaled down to the small window,
 * as a minimized video keeps its frame. Too small to read; it is a picture,
 * and taps go through it to the window.
 */
export function LessonReadingMiniature({
  article,
  frame: givenFrame,
}: {
  article: string;
  /** The picture to draw (a mini player brought back after a reload). */
  frame?: { width: number; scrollTop: number };
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 0, height: 0 });
  const [frame] = useState(() => givenFrame ?? { ...readingFrame });
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const measure = () => {
      if (box.clientWidth <= 0) return;
      const scale = box.clientWidth / frame.width;
      setFit({ scale, height: box.clientHeight / scale });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [frame.width]);

  return (
    <div
      ref={boxRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {fit.scale > 0 ? (
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{
            width: frame.width,
            // As tall as the small window holds, at the full width's scale.
            height: fit.height,
            transform: `scale(${fit.scale})`,
          }}
        >
          <LessonReadingStage
            article={article}
            initialScrollTop={frame.scrollTop}
            picture
          />
        </div>
      ) : null}
    </div>
  );
}
