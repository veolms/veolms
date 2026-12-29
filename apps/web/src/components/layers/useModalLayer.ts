import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import { useBackDismiss } from "../../navigation/useBackDismiss";
import { lockPageScroll } from "./pageScrollLock";

interface ModalLayer {
  element: HTMLElement;
  close: (() => void) | null;
}

/** Open pop-ups, the newest last: only that one answers the keyboard. */
const layers: ModalLayer[] = [];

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

/** Whether `target` is in the newest pop-up, which then takes its Escape. */
export function isInTopModalLayer(target: EventTarget | null): boolean {
  const top = layers[layers.length - 1];
  return Boolean(top && target instanceof Node && top.element.contains(target));
}

const FOCUSABLE =
  "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [contenteditable=true], [tabindex]:not([tabindex='-1'])";

function handleKeyDown(event: KeyboardEvent) {
  const top = layers[layers.length - 1];
  if (!top || event.defaultPrevented) return;

  if (event.key === "Escape") {
    // It ends the composing of a letter (Hindi, Japanese), nothing else.
    if (event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    // A menu inside it, or a native dialog over it, closes first.
    if (!top.close || target?.closest("[role=menu], [role=listbox]")) return;
    const nativeDialog = document.querySelector("dialog[open]");
    if (nativeDialog && !nativeDialog.contains(top.element)) return;
    event.preventDefault();
    // Whatever is under this pop-up must not take the same press.
    event.stopImmediatePropagation();
    top.close();
    return;
  }

  if (event.key !== "Tab") return;
  const active = document.activeElement;
  // A calendar opened from here is drawn elsewhere on the page and keeps the
  // keyboard too; a menu does that by itself.
  let holder: Element = top.element;
  if (active && active !== document.body && !holder.contains(active)) {
    const popUp = active.closest("[role=dialog]");
    if (!popUp || popUp.contains(holder)) return;
    holder = popUp;
  }
  keepTabIn(event, holder);
}

/** Tab past the last thing in `holder` goes on at its first one, and back. */
export function keepTabIn(
  event: Pick<KeyboardEvent, "shiftKey" | "preventDefault">,
  holder: Element,
) {
  const active = document.activeElement;
  const items = [...holder.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (item) => item.getClientRects().length > 0,
  );
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const atEdge =
    active === (event.shiftKey ? first : last) ||
    active === holder ||
    active === document.body;
  if (!atEdge) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}

/**
 * How every pop-up over the page behaves while it is on screen: the page
 * behind stays still, the keyboard stays inside and goes back to where it
 * was afterwards, and Escape and the phone's Back close the top one only.
 *
 * `ModalOverlay` and `SlideOverFrame` use it, so a pop-up built on either has
 * it already. Without `onClose` the pop-up keeps its own ways to close.
 *
 * Returns a function that closes it and then does something else, such as
 * opening another page: Back from there returns to the page, not to a closed
 * pop-up.
 */
export function useModalLayer(
  ref: RefObject<HTMLElement | null>,
  /** `false`: it stays open (it asks first). */
  onClose?: () => unknown,
) {
  // Read before the pop-up is on the page: a field in it may take the focus
  // as it appears.
  const [openedFrom] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  // The last close given: `dismissThen` still closes a pop-up whose caller
  // has withheld `onClose` while it saves.
  const onCloseRef = useRef(onClose);
  const canClose = Boolean(onClose);
  const canCloseRef = useRef(canClose);
  useLayoutEffect(() => {
    if (onClose) onCloseRef.current = onClose;
    canCloseRef.current = Boolean(onClose);
  });
  const restorePendingRef = useRef(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    restorePendingRef.current = false;
    // Read at the press, so that saving does not take the pop-up off the
    // stack and put it back (which moved the focus out and in again).
    const layer: ModalLayer = {
      element,
      get close() {
        return canCloseRef.current ? () => onCloseRef.current?.() : null;
      },
    };
    if (layers.push(layer) === 1)
      window.addEventListener("keydown", handleKeyDown);
    const releaseScroll = lockPageScroll();
    if (!element.contains(document.activeElement))
      element.focus({ preventScroll: true });

    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (layers.length === 0)
        window.removeEventListener("keydown", handleKeyDown);
      releaseScroll();
      // A moment later: React's development mode takes effects down and puts
      // them straight back, and that must not throw the focus out.
      restorePendingRef.current = true;
      queueMicrotask(() => {
        if (!restorePendingRef.current) return;
        const active = document.activeElement;
        if (
          openedFrom instanceof HTMLElement &&
          openedFrom.isConnected &&
          (!active || active === document.body || element.contains(active))
        )
          openedFrom.focus({ preventScroll: true });
      });
    };
  }, [openedFrom, ref]);

  return useBackDismiss({
    enabled: canClose,
    open: true,
    onDismiss: () => onCloseRef.current?.(),
  });
}
