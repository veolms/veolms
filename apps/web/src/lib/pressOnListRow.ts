/**
 * A press outside an open menu closes it. On a list row the same press would
 * also open the row, which nobody meant: this drops the click it ends in.
 * Buttons and other fields still work with that one press.
 */
export function dropClickOnListRow(press: Event): void {
  const target = press.target;
  if (!(target instanceof Element) || !target.closest(".item-look")) return;
  const drop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  // A menu that closes on the click itself has this very event in hand.
  if (press.type === "click") {
    drop(press);
    return;
  }
  window.addEventListener("click", drop, { capture: true, once: true });
  // A press that ends in no click (a drag) must not eat the next one.
  window.addEventListener(
    "pointerdown",
    () => window.removeEventListener("click", drop, true),
    { capture: true, once: true },
  );
}
