import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { memo } from "react";
import type { RefObject } from "react";
import type { LessonResource } from "@veolms/contracts";
import type { LessonCardMenuItem } from "@veolms/web-core";
import type { Lesson } from "./courseContent";
import { getCoursePlayerPath } from "./coursePlayerNavigation";
import { lessonContentTypeGlyph } from "../courses/curriculum/LessonContentTypeIcon";
import {
  LessonCardActionsMenu,
  type LessonCardMenuAction,
} from "./LessonCardActionsMenu";
import { LessonDeviceMark, useLessonDeviceState } from "./lessonDeviceCopy";
import { LessonCardQuickActions } from "./LessonCardQuickActions";
import {
  LESSON_CARD_ACTION_CLASS,
  LESSON_CARD_PLUGIN_ROW_ICON_CLASS,
} from "./lessonCardAction";
import { useShownLessonEditorTarget } from "./lessonEditorTarget";
import { NON_VIDEO_LESSON_LABELS } from "./lessonWithoutVideo";
import { endsTextSelection, notePress } from "./textSelectionClick";
import { useLessonHoverPreload } from "./useLessonHoverPreload";
import { useWebContributions } from "../lib/web-contributions";
import { leavesClickToBrowser } from "../shell/navigationLink";
import {
  LESSON_CARD_ACTIVE_SURFACE,
  LESSON_CARD_REST_SURFACE,
} from "./lessonCardSurfaces";
import "./curriculum-lesson-card.css";

const LESSON_PROGRESS_COMPLETE_THRESHOLD = 99.5;

/**
 * Bars of the "now playing" glyph. Each has its own resting height, so the
 * glyph still reads as an equalizer when the animation is off (reduced
 * motion), and a negative delay, so every bar starts mid-cycle.
 */
const NOW_PLAYING_BARS = [
  { height: "62%", delay: "-0.9s" },
  { height: "100%", delay: "-0.45s" },
  { height: "45%", delay: "0s" },
];

/**
 * The mark of the lesson that is open right now: an animated equalizer for
 * a video, since one is playing; for any other lesson, the icon every
 * lesson list shows for its type (an unknown type shows as a document).
 * The bars stand still in a closed Lessons sheet (`inert`), which stays in
 * the page: moving out of sight, they had the page drawn again every frame.
 */
function NowPlayingGlyph({
  contentType,
  className = "",
}: {
  contentType: string;
  className?: string;
}) {
  if (contentType !== "video") {
    const { Icon } = lessonContentTypeGlyph(contentType);
    return (
      <Icon
        size={15}
        weight="fill"
        className={`text-(--accent-ink,var(--accent)) ${className}`}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      className={`flex size-3.5 items-end justify-center gap-[2.5px] text-(--accent-ink,var(--accent)) ${className}`}
      aria-hidden="true"
    >
      {NOW_PLAYING_BARS.map((bar) => (
        <span
          key={bar.delay}
          className="w-[3px] origin-bottom rounded-full bg-current animate-[learning-lesson-now-playing_1.05s_ease-in-out_infinite] motion-reduce:animate-none [:root[data-rendering=software]_&]:animate-none [[inert]_&]:[animation-play-state:paused]"
          style={{ height: bar.height, animationDelay: bar.delay }}
        />
      ))}
    </span>
  );
}

export interface CurriculumLessonCardProps {
  lesson: Lesson;
  /**
   * The number the lesson is shown with: its place in its section, or in
   * the whole course when the learner has chosen that.
   */
  displayNumber: number;
  progress: number;
  isActive: boolean;
  isAvailable: boolean;
  /**
   * The visitor cannot play this lesson yet (not signed in, or without
   * access to the course). The card still opens the lesson, where they are
   * asked to log in or get access; a lock marks it in the list.
   */
  isLocked?: boolean;
  onSelectLesson: (lessonNumber: number) => void;
  onClose?: () => void;
  activeLessonRef?: RefObject<HTMLElement | null>;
  resources?: readonly LessonResource[];
  /**
   * Course slug or id; resources are downloaded through this course, and
   * plugin lesson actions act on it.
   */
  resourceCourseKey?: string;
  /** Opens the lesson's notes; left out when it has none (see Part C). */
  notes?: LessonCardMenuAction | null;
  /** "Edit lesson", for staff who may edit it; left out for everyone else. */
  editLesson?: { onOpen(): void } | null;
  /** Signed out: the card has no More menu. */
  viewerSignedIn?: boolean;
  hasQuiz?: boolean;
  /** The lesson's quiz is what the learner is looking at right now. */
  quizActive?: boolean;
  onOpenQuiz?: (lessonNumber: number) => void;
  /** The lesson has coding practice. */
  hasPractice?: boolean;
  /** The lesson's practice is open right now. */
  practiceActive?: boolean;
  onOpenPractice?: (lessonNumber: number) => void;
  portalContainer?: RefObject<HTMLElement | null>;
  /**
   * The course to preload the lesson through while the pointer rests on
   * it. Left out, the lesson is not preloaded.
   */
  hoverPreloadCourseKey?: string;
  /** Extra classes for the card itself (how it behaves off screen). */
  className?: string;
  /**
   * The lesson's place in its section and the section's lessons, for a list
   * that does not keep every card in the page: the card is then a list item
   * that says both to a screen reader.
   */
  posInSet?: number;
  setSize?: number;
}

/** Shown only while the card is marked so (see the card's attributes). */
const WHEN_UNAVAILABLE = "hidden [[data-unavailable]_&]:block";
const WHEN_COMPLETED = "hidden [[data-completed]_&]:block";
const WHEN_IN_PROGRESS = "hidden [[data-in-progress]_&]:block";
const WHEN_LOCKED = "hidden [[data-locked]_&]:block";
const UNLESS_LOCKED = "[[data-locked]_&]:hidden [[data-unavailable]_&]:hidden";

/*
 * In a narrow panel (under 330px of the lesson list, `@container/lessons` in
 * Curriculum.tsx) a card sets its title a size smaller in less padding, and
 * its buttons come down with its foot. Out of that list nothing changes.
 */
const CARD_PADDING_NARROW_CLASS =
  "@max-[330px]/lessons:px-2.5 @max-[330px]/lessons:pt-2";
const CARD_FOOT_NARROW_CLASS = "@max-[330px]/lessons:pb-1.5";
const CARD_TITLE_NARROW_CLASS = "@max-[330px]/lessons:text-[0.8125rem]/5";
const CARD_FACTS_NARROW_CLASS =
  "@max-[330px]/lessons:mt-1 @max-[330px]/lessons:text-xs/4";
// The actions keep the same distance from the card's right edge as from its
// foot, so the corner button sits square in the corner.
const CARD_ACTIONS_NARROW_CLASS =
  "@max-[330px]/lessons:right-1.5 @max-[330px]/lessons:bottom-1.5";
// In a narrow list the open lesson's notes, quiz and More do not fit beside
// its length and progress, so they take a row of their own below them, in
// the corner where every card keeps its More. The foot leaves that row's
// room: the card's narrow foot (pb-1.5), the 32px buttons and, above them,
// the gap the narrow card has between its title and its length (mt-1).
// Signed out, or on a lesson the learner cannot open, the card shows no
// notes or quiz (a locked one only its lock, beside its length), so its foot
// is the usual one.
const FOOT_UNDER_QUICK_ACTIONS_NARROW_CLASS =
  "@max-[330px]/lessons:pb-[calc(0.375rem+2rem+0.25rem)] @max-[330px]/lessons:[[data-unavailable]_&]:pb-1.5 @max-[330px]/lessons:[[data-locked]_&]:pb-1.5";

// The meta line's right end is under the card's buttons: room for each.
const CLEAR_OF_BUTTONS = ["", "mr-9", "mr-19", "mr-28", "mr-38"];

/**
 * The open lesson's mark, clear of its buttons: "Open in VS Code" is one more
 * while it is drawn beside the notes and quiz. Asked here and not with
 * `:has()` on the card: a rule of that kind had the browser restyle the
 * whole page (1,450 elements) for every lesson added to a list or taken away.
 */
function OpenLessonDeviceMark({
  label,
  buttonsBesideFacts,
}: {
  label: string;
  buttonsBesideFacts: number;
}) {
  const editor = useShownLessonEditorTarget() ? 1 : 0;
  return (
    <LessonDeviceMark
      label={label}
      // On a narrow card its buttons have a row of their own.
      className={`${CLEAR_OF_BUTTONS[buttonsBesideFacts + editor]} @max-[330px]/lessons:mr-0!`}
    />
  );
}

/**
 * One lesson in the course content list. Watch progress is the percentage
 * beside the duration; a finished lesson shows a green check instead. The open lesson has an accent wash
 * and an animated equalizer instead of any outline.
 *
 * The lesson itself is one link, so a press before the page's scripts run
 * opens it all the same; its notes, quiz and More buttons sit beside it
 * rather than inside it, because a link cannot contain them. Once the page
 * knows a lesson is locked or cannot be opened, it has no address and is a
 * button, on the same element: the built page has every lesson as a link and
 * React must find the element it was built with. Until then (a guest, a new
 * tab) a locked lesson has its address too. It opens the page a press opens
 * anyway, and the server decides what plays.
 *
 * Everything on the card that depends on who is looking (whether they may
 * play it, its lock, its tick, its progress) is in the markup whatever the
 * state, and attributes on the card pick what shows: `data-unavailable`
 * (not signed in: greyed, with a small lock by the length), `data-locked`
 * (signed in but without the course: a lock in the corner), `data-completed`
 * and `data-in-progress`. A lesson page is built for nobody in particular,
 * and a script in the document's head sets these from the browser's copies
 * before the page is drawn (lessonPageEarlyState.ts); the first render then
 * sets the same ones, so nothing on the card changes when it takes over.
 * The card's number and whether it is a preview are on it for that script.
 */
export const CurriculumLessonCard = memo(function CurriculumLessonCard({
  lesson,
  displayNumber,
  progress,
  isActive,
  isAvailable,
  isLocked = false,
  onSelectLesson,
  onClose,
  activeLessonRef,
  resources,
  resourceCourseKey,
  notes = null,
  editLesson = null,
  viewerSignedIn = true,
  hasQuiz = false,
  quizActive = false,
  onOpenQuiz,
  hasPractice = false,
  practiceActive = false,
  onOpenPractice,
  portalContainer,
  hoverPreloadCourseKey,
  className = "",
  posInSet,
  setSize,
}: CurriculumLessonCardProps) {
  const [number, title, duration, status, , contentType, lessonId] = lesson;
  const device = useLessonDeviceState(resourceCourseKey, lessonId, number);
  // The open lesson stays pressable: it is where the learner already is.
  const offlineMissing = device.blocked && !isActive && isAvailable;
  const hoverPreload = useLessonHoverPreload(
    hoverPreloadCourseKey,
    number,
    isAvailable &&
      !isLocked &&
      !isActive &&
      !offlineMissing &&
      (contentType ?? "video") === "video",
  );
  const completed =
    status === "done" || progress >= LESSON_PROGRESS_COMPLETE_THRESHOLD;
  const watched = completed ? 100 : Math.max(0, Math.min(100, progress));
  const inProgress = isAvailable && !completed && watched > 0;
  // A locked lesson shows its lock where the quiz and resources would be:
  // neither can be opened without the lesson.
  const showLock = isAvailable && isLocked;
  const hasQuizAction = hasQuiz && Boolean(onOpenQuiz);
  const hasPracticeAction = hasPractice && Boolean(onOpenPractice);
  const hasResources = Boolean(resourceCourseKey) && Boolean(resources?.length);
  // Actions plugins add to every lesson card (see web-core contributions).
  // They need the course to act on and, like the quiz, an unlocked lesson.
  const { lessonCardActions } = useWebContributions();
  const showContributed =
    isAvailable &&
    !isLocked &&
    Boolean(resourceCourseKey) &&
    lessonCardActions.length > 0;
  // Plugins that give a menu item appear in the More menu as that row; those
  // that give only a component appear there as their own button (below).
  const pluginItems: { id: string; item: LessonCardMenuItem }[] = [];
  if (showContributed && resourceCourseKey) {
    for (const { id, menuItem } of lessonCardActions) {
      let item: LessonCardMenuItem | null | undefined = null;
      try {
        item = menuItem?.({
          courseKey: resourceCourseKey,
          lessonNumber: number,
          displayNumber,
          lessonTitle: title,
          contentType: contentType ?? "video",
          isActive,
          actionClassName: LESSON_CARD_ACTION_CLASS,
        });
      } catch {
        // A plugin that throws is as if it did not apply to this lesson.
        item = null;
      }
      if (item) pluginItems.push({ id, item });
    }
  }
  // Plugins that give only a component draw their own button. It goes in
  // the More menu too, as a row of its own: nothing sits beside More.
  const pluginButtons =
    showContributed && resourceCourseKey
      ? lessonCardActions.flatMap(({ id, component, menuItem }) =>
          component && !menuItem ? [{ id, component }] : [],
        )
      : [];
  const quiz = hasQuizAction
    ? { active: quizActive, onOpen: () => onOpenQuiz?.(number) }
    : null;
  // Only the open lesson offers its notes and quiz, as buttons of their own
  // whatever the list's width. Every other lesson offers neither, not even
  // in its More menu: the learner opens the lesson to reach them.
  const hasQuickActions = isActive && (Boolean(notes) || hasQuizAction);
  const showMenu =
    viewerSignedIn &&
    (hasPracticeAction ||
      hasResources ||
      Boolean(editLesson) ||
      pluginItems.length > 0 ||
      pluginButtons.length > 0);
  // The whole corner is in the markup whenever there is a course to act on,
  // and put away by the card's attributes when nothing in it may show. It
  // is anchored to the card's right edge, so the More button that arrives
  // with a plugin once the page is running does not move anything.
  const hasActions =
    Boolean(resourceCourseKey) ||
    hasQuizAction ||
    hasPracticeAction ||
    showMenu;
  // A locked card shows its lock alone.
  const buttonsBesideFacts = showLock
    ? 1
    : (hasQuickActions ? (notes ? 1 : 0) + (quiz ? 1 : 0) : 0) +
      (showMenu ? 1 : 0);
  const lengthLabel =
    (contentType && NON_VIDEO_LESSON_LABELS[contentType]) || duration;
  const canPress = isAvailable && !offlineMissing;
  const href =
    canPress && !showLock && resourceCourseKey
      ? getCoursePlayerPath(resourceCourseKey, number)
      : undefined;

  return (
    <div
      role={posInSet === undefined ? undefined : "listitem"}
      aria-posinset={posInSet}
      aria-setsize={setSize}
      data-learning-radius-surface=""
      data-curriculum-lesson-card=""
      data-lesson-number={number}
      data-preview={lesson[4] ? "" : undefined}
      data-active={isActive || undefined}
      data-unavailable={isAvailable ? undefined : ""}
      data-locked={showLock || undefined}
      data-completed={completed || undefined}
      data-in-progress={inProgress || undefined}
      data-offline-missing={offlineMissing || undefined}
      className={`${className} group/lesson relative overflow-hidden rounded-xl transition-[background-color,box-shadow] duration-150 [&[data-offline-missing]]:opacity-55 [&[data-unavailable]]:opacity-55 ${
        isActive
          ? LESSON_CARD_ACTIVE_SURFACE
          : // Fainter than a section's card, so the sections stand out
            // as the headings and the lessons as the rows under them.
            `${LESSON_CARD_REST_SURFACE} [&:not([data-unavailable],[data-offline-missing])]:hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]`
      }`}
    >
      <a
        ref={activeLessonRef as RefObject<HTMLAnchorElement | null> | undefined}
        href={href}
        // The head's script sets the same two on a card it locks
        // (lessonPageEarlyState.ts).
        role={href ? undefined : "button"}
        tabIndex={!href && canPress ? 0 : undefined}
        aria-disabled={canPress ? undefined : true}
        // A drag selects the card's text; it does not carry the link away.
        draggable={false}
        // The corners of its focus ring, as a button's.
        data-control-radius-surface=""
        title={isAvailable ? undefined : "Log in to watch this lecture"}
        aria-current={isActive ? "true" : undefined}
        onPointerEnter={hoverPreload?.onPointerEnter}
        onPointerLeave={hoverPreload?.onPointerLeave}
        onFocus={hoverPreload?.onFocus}
        onBlur={hoverPreload?.onBlur}
        onPointerDownCapture={notePress}
        onPointerDown={hoverPreload?.onPointerDown}
        onClick={(event) => {
          // The card's text can be selected like any text; a drag, or a
          // click that only lets go of a selection, does not open the lesson.
          // Ctrl or Cmd opens a new tab even while text is selected; Shift
          // and Alt are how text is selected.
          const forNewTab = Boolean(href) && (event.ctrlKey || event.metaKey);
          if (!canPress || (!forNewTab && endsTextSelection(event))) {
            event.preventDefault();
            return;
          }
          if (href && leavesClickToBrowser(event)) return;
          event.preventDefault();
          hoverPreload?.cancel();
          onSelectLesson(number);
          onClose?.();
        }}
        // Space opens the lesson as it is let go, as on a button, and Enter
        // too where there is no link to do it. Not after a mouse click: the
        // video's player has taken Space then (its keyboard/guards.ts, which
        // reads the mark).
        data-space-activates=""
        onKeyDown={(event) => {
          if (event.defaultPrevented) return;
          if (event.key === " ") event.preventDefault();
          if (event.key === "Enter" && !href) event.currentTarget.click();
        }}
        onKeyUp={(event) => {
          if (event.defaultPrevented || event.key !== " ") return;
          event.currentTarget.click();
        }}
        // Every card keeps room for an action at its foot (a download, the
        // quiz, the lock), whether or not it has one yet: actions a plugin
        // adds arrive once the page is running, and the card used to grow
        // then. A card is as tall before as after; only a title on two
        // lines makes it taller.
        className="block w-full cursor-pointer text-left no-underline select-text [-webkit-touch-callout:none] focus-visible:-outline-offset-2! [[data-offline-missing]_&]:cursor-not-allowed [[data-unavailable]_&]:cursor-not-allowed"
      >
        {/* The card's padding is on this, not on the link, so that a drag
            begun anywhere on the card starts in its text and selects it
            (one begun on the link's own box would not). */}
        <span
          className={`block px-3 pt-3 pb-2.5 ${CARD_PADDING_NARROW_CLASS} ${hasQuickActions ? FOOT_UNDER_QUICK_ACTIONS_NARROW_CLASS : CARD_FOOT_NARROW_CLASS}`}
        >
          {/* Whole-pixel line heights here and in the meta line below: the
            cards stack, so a line box a fraction of a pixel tall would put
            every card after it on a fractional position, where a later
            paint (hydration's) snaps the text a pixel away from where the
            first paint had it. */}
          <span
            className={`line-clamp-2 text-[0.875rem]/5 font-medium text-(--text) ${CARD_TITLE_NARROW_CLASS} [[data-active]_&]:font-semibold [[data-completed]:not([data-active])_&]:text-[color-mix(in_srgb,var(--text)_72%,transparent)]`}
            // A title longer than two lines is cut off; hovering shows all of it.
            title={isAvailable ? title : undefined}
          >
            {displayNumber}. {title}
          </span>
          <span
            className={`mt-1.5 flex min-h-8 items-center gap-1.5 text-[0.8125rem]/5 font-medium tabular-nums text-(--muted) ${CARD_FACTS_NARROW_CLASS}`}
          >
            <LockSimple
              size={13}
              weight="fill"
              className={WHEN_UNAVAILABLE}
              aria-hidden="true"
            />
            {isActive ? (
              // Nothing is open on a locked lesson, so no mark. A lesson
              // already finished keeps its tick beside the mark.
              <NowPlayingGlyph
                contentType={contentType ?? "video"}
                className={UNLESS_LOCKED}
              />
            ) : null}
            <CheckCircle
              size={17}
              weight="fill"
              className={`text-(--success) ${WHEN_COMPLETED}`}
              aria-hidden="true"
            />
            <span>{lengthLabel}</span>
            {/* A drawn dot: the middle-dot character sits below the centre
              of these digits. */}
            <span
              className={`size-[3px] shrink-0 rounded-full bg-current ${WHEN_IN_PROGRESS}`}
              aria-hidden="true"
            />
            <span className={WHEN_IN_PROGRESS} data-lesson-watched="">
              {`${Math.round(watched)}% complete`}
            </span>
            {!device.label || !isAvailable ? null : hasQuickActions &&
              !showLock ? (
              <OpenLessonDeviceMark
                label={device.label}
                buttonsBesideFacts={buttonsBesideFacts}
              />
            ) : (
              <LessonDeviceMark
                label={device.label}
                className={`${CLEAR_OF_BUTTONS[buttonsBesideFacts]} ${
                  hasQuickActions ? "@max-[330px]/lessons:mr-0!" : ""
                }`}
              />
            )}
            {/* Said after the lesson's length to a screen reader, each part
              only while the card is in that state. */}
            <span className={`sr-only ${WHEN_UNAVAILABLE}`}>
              , log in to watch
            </span>
            {isActive ? (
              <span
                className={`sr-only hidden [[data-curriculum-lesson-card]:not([data-unavailable]):not([data-locked])_&]:block`}
              >
                {contentType === "document" || contentType === "image"
                  ? ", now reading"
                  : contentType === "quiz"
                    ? ", now open"
                    : contentType === "audio"
                      ? ", now listening"
                      : ", now playing"}
              </span>
            ) : null}
            <span
              className={`sr-only hidden [[data-completed]:not([data-unavailable])_&]:block`}
            >
              , completed
            </span>
            <span className={`sr-only ${WHEN_LOCKED}`}>, locked</span>
          </span>
        </span>
      </a>
      {hasActions ? (
        <div
          data-lesson-card-actions=""
          className={`absolute right-2.5 bottom-2.5 flex items-center gap-1.5 [[data-unavailable]_&]:hidden ${CARD_ACTIONS_NARROW_CLASS}`}
        >
          {/* Not a button: the card itself opens the lesson. It lets a
              click through to the card underneath. */}
          <span
            className="pointer-events-none size-8 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--accent)_22%,var(--canvas))] text-(--accent-ink,var(--accent)) hidden [[data-locked]_&]:inline-flex"
            title="Locked"
            aria-hidden="true"
          >
            <LockSimple size={16} weight="fill" />
          </span>
          {/* The open lesson's notes and quiz have buttons of their own,
              in every list, however narrow. */}
          {hasQuickActions ? (
            <LessonCardQuickActions
              notes={notes}
              quiz={quiz}
              displayNumber={displayNumber}
              lessonTitle={title}
              className={UNLESS_LOCKED}
            />
          ) : null}
          {/* The More button holds the rest the lesson offers: practice,
              resources and all that plugins add (their own buttons
              included, such as a download). Never notes or quiz. It shows
              on every card the learner can open, hovered or not. */}
          {showMenu ? (
            <span className={`flex ${UNLESS_LOCKED}`}>
              <LessonCardActionsMenu
                lessonTitle={title}
                editLesson={editLesson}
                practice={
                  hasPracticeAction
                    ? {
                        active: practiceActive,
                        onOpen: () => onOpenPractice?.(number),
                      }
                    : null
                }
                resources={
                  hasResources && resources && resourceCourseKey
                    ? {
                        items: resources,
                        courseKey: resourceCourseKey,
                        lessonNumber: number,
                      }
                    : null
                }
                pluginItems={pluginItems}
                pluginButtons={
                  resourceCourseKey && pluginButtons.length > 0
                    ? {
                        components: pluginButtons,
                        props: {
                          courseKey: resourceCourseKey,
                          lessonNumber: number,
                          displayNumber,
                          lessonTitle: title,
                          contentType: contentType ?? "video",
                          isActive,
                          actionClassName: LESSON_CARD_PLUGIN_ROW_ICON_CLASS,
                        },
                      }
                    : null
                }
                portalContainer={portalContainer}
              />
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
