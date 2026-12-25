/**
 * The first thing in the course editor: room for the status bar in the top
 * bar's colour, so the notices and the top bar under it start below the
 * clock. The editor takes off the page's own padding, which keeps that room
 * on other pages. No height where the page does not touch the top of the
 * screen, or the screen has no status bar.
 */
export function CourseEditorStatusBarSpace() {
  return (
    <div
      aria-hidden="true"
      // On a phone the shell keeps 8px above the editor (course-wizard.css).
      className="h-(--application-page-inset-top,0px) shrink-0 bg-(--header) max-[640px]:h-[max(0px,calc(var(--application-page-inset-top,0px)-8px))]"
    />
  );
}
