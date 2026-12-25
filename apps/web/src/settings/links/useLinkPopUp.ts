import { useLayoutEffect, useRef, type RefObject } from "react";

import { useBackDismiss } from "../../navigation/useBackDismiss";

/**
 * A link's drawer and message preview while they are open: the focus moves in
 * and goes back afterwards, and Escape and the phone's Back close the top one
 * only.
 */
export function useLinkPopUp(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });
  useBackDismiss({ open: true, onDismiss: () => onCloseRef.current() });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const openedFrom = document.activeElement;
    if (!element.contains(openedFrom)) element.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A menu inside it, or a pop-up opened over it, closes first.
      if (
        event.target instanceof Element &&
        event.target.closest("[role=menu], [role=listbox]")
      )
        return;
      const covered = [
        ...document.querySelectorAll("[aria-modal=true], dialog[open]"),
      ].some(
        (popUp) =>
          element.compareDocumentPosition(popUp) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
      if (covered) return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (openedFrom instanceof HTMLElement && openedFrom.isConnected)
        openedFrom.focus({ preventScroll: true });
    };
  }, [ref]);
}
