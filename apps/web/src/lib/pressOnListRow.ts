/**
 * A press outside an open menu closes it. On a list row the same press would
 * also open the row, which nobody meant: this drops the click it ends in.
 * Buttons and other fields still work with that one press. Says whether the
 * press was on a row.
 */
export function dropClickOnListRow(press: Event): boolean {
  const target = press.target;
  if (!(target instanceof Element) || !target.closest(".item-look"))
    return false;
  const drop = (event: Event) => {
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
