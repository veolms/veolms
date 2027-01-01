import { useRef, type MouseEvent } from "react";

/** Off the box of a native dialog: on its `::backdrop`. */
function onBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const box = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  );
}

/**
 * Spread on a native `<dialog>` whose box is its card: a press on the
 * backdrop closes it. Only one that began there, so that a text selection
 * dragged past the card's edge does not.
 */
export function useBackdropPress(onClose: () => void) {
  const beganRef = useRef(false);
  return {
    onPointerDown: (event: MouseEvent<HTMLDialogElement>) => {
      beganRef.current = onBackdrop(event);
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      const began = beganRef.current;
      beganRef.current = false;
      if (began && onBackdrop(event)) onClose();
    },
  };
}
