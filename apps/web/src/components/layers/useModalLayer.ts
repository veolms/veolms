/**
 * Whether anything over the page holds it: page shortcuts stand down then.
 * `except` names a layer that does not count, such as a full-screen page.
 */
export function isModalOpen(except?: string): boolean {
  return [
    ...document.querySelectorAll(
      "[aria-modal=true]:not(dialog), dialog[open], [data-dialog-open], [data-modal=true] > [data-slot=drawer-popup][data-open]",
    ),
  ].some((layer) => !except || !layer.matches(except));
}
