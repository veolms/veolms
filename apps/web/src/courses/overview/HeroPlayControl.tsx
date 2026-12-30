import type { ReactNode } from "react";
import type { LessonOpenIntent } from "../../learning/lessonOpenIntent";
import { leavesClickToBrowser } from "../../shell/navigationLink";

interface HeroPlayControlProps extends Partial<LessonOpenIntent["handlers"]> {
  /** Where the press leads. Without it (the editor's preview) it is a button. */
  href?: string;
  disabled?: boolean;
  onOpen: () => void;
  className: string;
  children: ReactNode;
  title?: string;
  "aria-label"?: string;
  "data-course-card-early"?: string;
}

/**
 * The hero's way into the lessons, in each of its places: a link, so a press
 * before the app has started, or for a new tab, is the browser's own.
 */
export function HeroPlayControl({
  href,
  disabled = false,
  onOpen,
  ...shared
}: HeroPlayControlProps) {
  if (!href || disabled) {
    return (
      <button type="button" {...shared} onClick={onOpen} disabled={disabled} />
    );
  }
  return (
    <a
      {...shared}
      href={href}
      draggable={false}
      // As every button here (foundation.css): the text around it decides.
      style={{ font: "inherit" }}
      onClick={(event) => {
        if (leavesClickToBrowser(event)) return;
        event.preventDefault();
        onOpen();
      }}
    />
  );
}
