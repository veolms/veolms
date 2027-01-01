/**
 * A press outside an open menu closes it. On a list row the same press would
 * also open the row, which nobody meant: this drops the click it ends in.
 * Buttons, in the row too, and other fields still work with that one press.
 * Says whether the press was one that opens a row.
 */
export function dropClickOnListRow(press: Event): boolean {
  const target = press.target;
  if (!(target instanceof Element) || !target.closest(".item-look"))
    return false;
  // The row's own small buttons, such as copy and the switch.
  const control = target.closest("button, a, input");
  if (control && !control.hasAttribute("data-opens-row")) return false;
  const drop = (event: MouseEvent) => {
    // From the keyboard: no part of this press.
    if (event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", drop, { capture: true, once: true });
  // A press that ends in no click (a drag) must not eat the next one.
  window.addEventListener(
    "pointerdown",
    () => window.removeEventListener("click", drop, true),
    { capture: true, once: true },
  );
  return true;
}
