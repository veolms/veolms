/**
 * The first thing in a page whose tabs stay pinned below the status bar: a
 * band of the page's own ground, as tall as the status bar, held at the top
 * of the window. The page scrolls away under it, so nothing can be seen or
 * tapped between the pinned tabs and the top of the screen. Unscrolled it
 * lies on that same colour and cannot be seen.
 *
 * Edge to edge it draws the line at the page's left edge again, as the page
 * does (settings/preferences-responsive.css), since it lies over it.
 *
 * It takes no room, and has no height where the page does not touch the top
 * of the screen (`--application-page-inset-top` is set only where it does)
 * or the screen has no status bar.
 */
export function StatusBarBand() {
  return (
    <div
      aria-hidden="true"
      className="sticky top-0 z-25 -mt-(--application-page-block-start) mr-[calc(-1*(var(--application-page-inline-gutter,0px)+var(--application-page-inset-right,0px)))] mb-[calc(var(--application-page-block-start)-var(--application-page-inset-top,0px))] -ml-(--application-page-inline-gutter) h-(--application-page-inset-top,0px) bg-(--card-ground,var(--main-surface)) [:root[data-content-layout=edge-to-edge]_&]:shadow-[inset_1px_0_color-mix(in_srgb,var(--surface-strong)_60%,transparent)]"
    />
  );
}
