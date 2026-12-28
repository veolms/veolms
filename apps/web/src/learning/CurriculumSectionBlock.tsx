import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import type { ReactNode, Ref } from "react";
import { formatTotalLessonDuration } from "./courseContent";
import type { CourseSection } from "./courseContent";
import { CurriculumProgressBar } from "./CurriculumProgressBar";

/**
 * How far down the panel an open section's heading holds: under the bar of
 * chips as it stands once stuck (56px, the two buttons) and the room kept
 * under that (STICKY_BAR_GAP). The class is the one place it is set; code
 * that needs the number reads it off the heading.
 */
const STUCK_HEADING_TOP_CLASS = "top-[66px]";
/**
 * The setting as the document's head found it, before the panel reads it
 * (`data-curriculum-stick-open-section`, settingsPreferences.ts): a heading
 * drawn held while the setting is off stays in the list's flow.
 */
const STICK_SETTING_OFF_CLASS =
  "[:root[data-curriculum-stick-open-section=off]_&]:relative!";
/**
 * The heading's share of the block's frame while the section is open: the
 * top and the sides, and the bottom edge only once the frame's own has
 * gone behind it (useStuckSectionHeadings gives it a width,
 * `--section-foot-border-width`, then, and `--section-foot-radius` as the heading's bottom corners round
 * off along the frame's foot). Overflow is hidden so the progress bar at
 * its foot stays inside those corners.
 */
const OPEN_HEADING_FRAME_CLASS =
  "overflow-hidden rounded-t-2xl border-[color-mix(in_srgb,var(--accent)_32%,transparent)] [border-bottom-width:var(--section-foot-border-width,0px)] [border-bottom-left-radius:var(--section-foot-radius,0px)] [border-bottom-right-radius:var(--section-foot-radius,0px)]";
/**
 * The lessons' frame paints only below the heading's bottom edge
 * (`--frame-clip-top`, set by useStuckSectionHeadings while the heading
 * holds; nothing is clipped otherwise), so none of its sides shows beside
 * the heading's corners.
 */
const LESSONS_FRAME_CLASS =
  "rounded-b-2xl border border-t-0 [clip-path:inset(var(--frame-clip-top,0px)_0_0_0)]";

/*
 * A narrow panel (the lesson list is the container, `@container/lessons`):
 * under 330px of list, about a 360px panel, the sections and lesson cards
 * (CurriculumLessonCard) set smaller type in less room, so a title keeps more
 * of its words on fewer lines; under 230px, about a 260px panel (a phone's
 * Lessons panel beside a full-screen video, dragged small), a section's line
 * of facts under its title goes too, and its count (the bar under the
 * heading still shows how far it has come), leaving the title the room, and
 * a word too long for a line breaks rather than being cut off. The resizing
 * itself is unchanged.
 */
const SECTION_TOGGLE_NARROW_CLASS =
  "@max-[330px]/lessons:gap-2 @max-[330px]/lessons:px-3 @max-[330px]/lessons:py-2.5";
const SECTION_TITLE_NARROW_CLASS =
  "@max-[330px]/lessons:text-sm/5 @max-[230px]/lessons:wrap-break-word";
const SECTION_FACTS_NARROW_CLASS =
  "@max-[330px]/lessons:text-xs/4 @max-[230px]/lessons:hidden";
const SECTION_COUNT_NARROW_CLASS =
  "@max-[330px]/lessons:text-xs/4 @max-[230px]/lessons:hidden";
const SECTION_CARET_NARROW_CLASS = "@max-[330px]/lessons:size-6";

/** On a section's lessons: see `openSectionsAtOnce`. */
const SECTION_OPENING_AT_ONCE_CLASS =
  "[.learning-curriculum[data-sections-opening-at-once]_&.is-open]:transition-none!";

/**
 * A closed section is not styled or laid out while it is off screen. Built
 * in a sheet kept while closed and shown by a tap, the 29 closed headings
 * of a 30-section course were most of what that tap restyled (1,570 of
 * the sheet's elements, against 580 without them: 9 Dec 2026). They stand
 * at a heading's height meanwhile (79px; 103 when the title takes two
 * lines). Not while something in it has focus: the skipping clips to the
 * section's edges, and its heading's focus ring is drawn just outside.
 */
const CLOSED_SECTION_OFF_SCREEN_CLASSES =
  "[&:not(:focus-within)]:[content-visibility:auto] [contain-intrinsic-size:auto_79px]";

/** A small drawn dot between the facts of a line. */
export function Dot() {
  return (
    <span
      aria-hidden="true"
      className="size-[3px] shrink-0 rounded-full bg-current opacity-70"
    />
  );
}

interface CurriculumSectionBlockProps {
  section: CourseSection;
  sectionRef?: Ref<HTMLElement>;
  isOpen: boolean;
  completedLessons: number;
  /** Whether there is anything to list under the heading. */
  hasLessons: boolean;
  /** The mini player's dense rows. */
  compact: boolean;
  /** An open section's heading holds under the bar of chips. */
  stickHeading: boolean;
  /** A closed section off screen is not styled or laid out. */
  skipOffScreen: boolean;
  onToggle: (sectionId: number) => void;
  onCollapseEnd: (sectionId: number) => void;
  /** The lessons. */
  children: ReactNode;
}

/**
 * One section of the course content: its heading and the frame around its
 * lessons.
 */
export function CurriculumSectionBlock({
  section,
  sectionRef,
  isOpen,
  completedLessons,
  hasLessons,
  compact,
  stickHeading,
  skipOffScreen,
  onToggle,
  onCollapseEnd,
  children,
}: CurriculumSectionBlockProps) {
  const lessonCount = section.lessons.length;
  const sectionDuration = formatTotalLessonDuration(section.lessons);
  const sectionProgress = `${completedLessons}/${lessonCount}`;
  const sectionComplete = lessonCount > 0 && completedLessons === lessonCount;
  return (
    <section
      ref={sectionRef}
      data-curriculum-section={section.id}
      // In the full panel a section is a block of its own, as on
      // the course's page: a thin edge and a faint fill, which
      // take a trace of the accent while it is open. The frame is
      // drawn in two halves, the top by the heading and the bottom
      // by the lessons, so that when the heading holds to the top
      // of the panel (the setting) its corners and sides travel
      // with it and the lessons' sides carry on straight below;
      // the block itself draws nothing. While a heading holds, the
      // frame paints only below it, and as the section ends the
      // heading's bottom corners round off along the frame's foot
      // (useStuckSectionHeadings), so the block closes up into one
      // card instead of the heading lying over the corners.
      // An open block reaches out past the list's 14px gutter to
      // 1px from the panel's edges, and draws back in as it shuts.
      // On a phone every block already runs 1px short of the sheet's
      // edges (learning.css), so there is nothing to reach out to.
      // Beside a full-screen video it reaches out at every width,
      // as in the wide panel (`phone-sheet`, styles.css).
      //
      // The mini player's rows are dense and keep their faint
      // hairline between sections, half a pixel thick: a full
      // pixel there is two on a scaled screen, and reads as a bar.
      className={
        compact
          ? "learning-curriculum__section relative after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:origin-bottom after:scale-y-50 after:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] after:content-['']"
          : `learning-curriculum__section relative transition-[margin] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${isOpen ? "-mx-[13px] phone-sheet:mx-0" : `mx-0 ${skipOffScreen ? CLOSED_SECTION_OFF_SCREEN_CLASSES : ""}`}`
      }
      data-fixed-radius={compact ? undefined : ""}
      // The lessons it numbers, and whether every one is done,
      // for the heading's tick and count (see the course's
      // progress above): "4-16".
      data-lesson-range={
        section.lessons.length > 0
          ? `${section.lessons[0]![0]}-${section.lessons[section.lessons.length - 1]![0]}`
          : undefined
      }
      data-section-complete={sectionComplete || undefined}
      // For the lessons a learner holding part of the course
      // opens (`lessonPageEarlyState`).
      data-section-id={section.sectionId}
      data-expanded={isOpen}
    >
      <button
        type="button"
        onClick={() => onToggle(section.id)}
        aria-expanded={isOpen}
        // The top half of the block's frame (all of it while the
        // section is closed). An open section's heading is picked
        // out in a dark shade of the accent (deeper than the panel,
        // as the bar of chips is on a phone), opaque: with the setting on it holds flush under the bar
        // of chips, 56px, while its lessons pass behind it.
        className={
          compact
            ? "learning-curriculum__section-toggle"
            : `learning-curriculum__section-toggle group/section relative flex w-full cursor-pointer items-center gap-3 border px-4 py-3.5 ${SECTION_TOGGLE_NARROW_CLASS} text-left text-(--text) transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) ${
                isOpen
                  ? `${OPEN_HEADING_FRAME_CLASS} bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))] hover:bg-[color-mix(in_srgb,var(--accent)_13%,var(--surface))] ${stickHeading ? `sticky ${STUCK_HEADING_TOP_CLASS} z-2 ${STICK_SETTING_OFF_CLASS}` : ""}`
                  : "overflow-hidden rounded-2xl border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--text)_4.5%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
              }`
        }
      >
        {compact ? (
          <>
            <span
              className={`learning-curriculum__section-arrow${isOpen ? " is-open" : ""}`}
              aria-hidden="true"
            >
              <CaretDown size={17} />
            </span>
            <span className="min-w-0 flex-1 truncate">
              Section {section.id}: {section.title}
            </span>
            <span
              className="learning-curriculum__section-progress"
              data-curriculum-section-count=""
            >
              {sectionProgress}
            </span>
          </>
        ) : (
          <>
            {/* The title, with the section's facts in a small
                            line under it: its number, how many lessons, how
                            long. */}
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              {/* Whole, even line heights (see the lesson card):
                              the sections stack too, and the count and
                              caret are centred against this column, so an
                              odd height would put them on a half pixel. */}
              {/* A section reads as a heading over its lessons:
                              bold, a size above a lesson's title (16px over
                              14px, the user's call; they were all but the
                              same), in the case it was written in. */}
              <span
                className={`line-clamp-2 text-base/6 font-bold tracking-[-0.01em] ${SECTION_TITLE_NARROW_CLASS}`}
              >
                <span className="sr-only">Section {section.id}: </span>
                {section.title}
              </span>
              <span
                className={`inline-flex flex-wrap items-center gap-x-1.5 text-[0.78rem]/5 font-medium text-(--muted) tabular-nums ${SECTION_FACTS_NARROW_CLASS}`}
              >
                <span aria-hidden="true">Section {section.id}</span>
                <Dot />
                <span>
                  {lessonCount} {lessonCount === 1 ? "lesson" : "lessons"}
                </span>
                {sectionDuration ? (
                  <>
                    <Dot />
                    <span>{sectionDuration}</span>
                  </>
                ) : null}
              </span>
            </span>
            <span className="sr-only" data-curriculum-section-spoken="">
              {`${completedLessons} of ${lessonCount} lessons completed`}
            </span>
            {/* How far the section has come, then a round caret
                            that turns as it opens. A finished section shows
                            a green tick in place of its count. */}
            <span className="flex shrink-0 items-center gap-2">
              {/* Both are in the markup; the section's own
                              attribute picks one (see the course's
                              progress above). */}
              <CheckCircle
                size={18}
                weight="fill"
                className="hidden text-(--success) [[data-section-complete]_&]:block"
                aria-hidden="true"
              />
              <span
                className={`text-[0.8rem]/5 font-semibold text-(--text-secondary,var(--muted)) tabular-nums [[data-section-complete]_&]:hidden ${SECTION_COUNT_NARROW_CLASS}`}
                aria-hidden="true"
                data-curriculum-section-count=""
              >
                {sectionProgress}
              </span>
              <span
                className={`learning-curriculum__section-arrow size-7 ${SECTION_CARET_NARROW_CLASS} rounded-full bg-[color-mix(in_srgb,var(--text)_6%,transparent)] transition-[transform,background-color,color] group-hover/section:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] group-hover/section:text-(--text) ${
                  isOpen ? "is-open text-(--text)" : "text-(--muted)"
                }`}
                aria-hidden="true"
              >
                <CaretDown size={14} weight="bold" />
              </span>
            </span>
            <CurriculumProgressBar
              percent={
                lessonCount > 0 ? (completedLessons / lessonCount) * 100 : 0
              }
              hidden={!isOpen && (completedLessons === 0 || sectionComplete)}
            />
          </>
        )}
      </button>
      {hasLessons && (
        <div
          className={`learning-curriculum__section-lessons ${SECTION_OPENING_AT_ONCE_CLASS} ${isOpen ? "is-open" : ""} ${
            compact
              ? ""
              : `${LESSONS_FRAME_CLASS} ${
                  isOpen
                    ? "border-[color-mix(in_srgb,var(--accent)_32%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,transparent)]"
                    : "border-transparent bg-transparent"
                }`
          }`}
          aria-hidden={!isOpen ? true : undefined}
          inert={!isOpen ? true : undefined}
          data-curriculum-section-panel={section.id}
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget) {
              onCollapseEnd(section.id);
            }
          }}
        >
          <div className="learning-curriculum__section-lessons-inner">
            {children}
          </div>
        </div>
      )}
    </section>
  );
}
