import "./fullscreen-lessons-drag.css";

/**
 * Where a drag of the divider between a full-screen video and its lessons
 * puts the width it has reached.
 *
 * The width at rest is on the player, as a property everything in it
 * inherits. Writing that on every frame of a drag made the browser re-style
 * the whole lesson list each time, though nothing in the list uses it: 70 to
 * 90 ms a frame on a course of 684 lessons, where laying the list and the
 * video out at the new width takes under 10. A drag therefore leaves it
 * alone and writes onto the few elements sized from it, as properties that
 * are not inherited (the page's own list does the same, curriculumDragWidth.ts).
 */
const PANE_WIDTH_PROPERTY = "--learning-fullscreen-video-pane-width";
const DRAG_PANE_WIDTH_PROPERTY = "--fullscreen-lessons-drag-pane-width";
const DRAG_OFFSET_PROPERTY = "--fullscreen-lessons-drag-offset-x";
const DRAGGING_ATTRIBUTE = "data-fullscreen-lessons-dragging";
const PANEL_SELECTOR = "[data-learning-fullscreen-course-panel]";

/** On every element of the player sized or placed from the video's width. */
export const FULLSCREEN_LESSONS_SIZED_CLASS = "fullscreen-lessons-sized";

/** The panel's place: where the drag has it, else where it rests. */
export const FULLSCREEN_LESSONS_PANEL_TRANSFORM = `translate3d(var(${DRAG_OFFSET_PROPERTY}, var(--learning-fullscreen-panel-offset-x, 0px)), 0, 0)`;

// The same string as the player's own style (LessonVideoPlayer.tsx), so the
// render that commits a width agrees with it.
const paneWidth = (percent: number) =>
  `calc(var(--player-screen-width, 100dvw) * ${percent} / 100)`;

export function applyFullscreenLessonsDrag(
  shell: HTMLElement,
  videoWidthPercent: number,
) {
  if (!shell.hasAttribute(DRAGGING_ATTRIBUTE)) {
    shell.setAttribute(DRAGGING_ATTRIBUTE, "");
  }
  const width = paneWidth(videoWidthPercent);
  for (const element of shell.querySelectorAll<HTMLElement>(
    `.${FULLSCREEN_LESSONS_SIZED_CLASS}`,
  )) {
    element.style.setProperty(DRAG_PANE_WIDTH_PROPERTY, width);
  }
  // The panel gets its sum whole: a width set on it for the sum to use
  // would be one more thing for its list to inherit.
  shell
    .querySelector<HTMLElement>(PANEL_SELECTOR)
    ?.style.setProperty(
      DRAG_OFFSET_PROPERTY,
      `max(0px, calc(${width} - calc(var(--player-screen-height, 100dvh) * 16 / 9)))`,
    );
}

/** Hands the width back to the player, which rests at `videoWidthPercent`. */
export function endFullscreenLessonsDrag(
  shell: HTMLElement,
  videoWidthPercent: number,
) {
  shell.style.setProperty(PANE_WIDTH_PROPERTY, paneWidth(videoWidthPercent));
  shell.removeAttribute(DRAGGING_ATTRIBUTE);
  for (const element of shell.querySelectorAll<HTMLElement>(
    `.${FULLSCREEN_LESSONS_SIZED_CLASS}`,
  )) {
    element.style.removeProperty(DRAG_PANE_WIDTH_PROPERTY);
  }
  shell
    .querySelector<HTMLElement>(PANEL_SELECTOR)
    ?.style.removeProperty(DRAG_OFFSET_PROPERTY);
}
