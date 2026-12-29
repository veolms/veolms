import { useEffect, useRef } from "react";

const rowButton = (task: string) =>
  `${task ? `[data-task="${task}"]` : "[data-task]"} [data-opens-row]`;

/** After a panel closed and took the keyboard with it: once it has gone. */
const whenLost = (find: () => HTMLElement | null) =>
  window.setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body)
      return;
    find()?.focus({ preventScroll: true });
  }, 400);

/** To this task's row, or the first one when it is not in the list. */
export const focusRowIfLost = (task = "") =>
  whenLost(
    () =>
      document.querySelector<HTMLElement>(rowButton(task)) ??
      document.querySelector<HTMLElement>(rowButton("")),
  );

export const focusNewTaskButton = () =>
  whenLost(() => document.querySelector<HTMLElement>("[data-new-task]"));

/**
 * Keeps the keyboard in the list when the thing it was on goes: a row that
 * left it or was deleted hands it to the first row, and an Undo to the row
 * it brought back. Put the result on the page's `onFocus`.
 */
export function useListKeyboard() {
  const last = useRef<{ element: Element; task: string; wait: boolean } | null>(
    null,
  );
  useEffect(() => {
    const was = last.current;
    if (!was || was.element.isConnected) return;
    if (document.activeElement && document.activeElement !== document.body)
      return;
    const next =
      document.querySelector<HTMLElement>(rowButton(was.task)) ??
      (was.wait ? null : document.querySelector<HTMLElement>(rowButton("")));
    next?.focus({ preventScroll: true });
  });
  return (event: { target: Element }) => {
    const undo = event.target.closest<HTMLElement>("[data-task-undo]");
    const row = event.target.closest<HTMLElement>("[data-task]");
    if (undo)
      last.current = {
        element: event.target,
        task: undo.dataset.taskUndo ?? "",
        wait: true,
      };
    else if (row)
      last.current = {
        element: event.target,
        task: row.dataset.task ?? "",
        wait: false,
      };
    // Menus and windows open from a row; anything else on the page took over.
    else if (!event.target.closest("[role=menu], [role=dialog]"))
      last.current = null;
  };
}
