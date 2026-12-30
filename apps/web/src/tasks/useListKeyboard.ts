import { useEffect, useRef } from "react";

const rowButton = (task: string) =>
  `${task ? `[data-task="${task}"]` : "[data-task]"} [data-opens-row]`;

/**
 * For a control about to go (a panel closing, a window shutting): once the
 * keyboard is lost, within a few seconds, it goes where `find` says.
 */
export function focusOnceLost(find: () => HTMLElement | null, tries = 30) {
  window.setTimeout(() => {
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected) {
      if (tries > 1) focusOnceLost(find, tries - 1);
      return;
    }
    find()?.focus({ preventScroll: true });
  }, 100);
}

/** To this task's row, or the first one when it is not in the list. */
export const focusRowIfLost = (task = "") =>
  focusOnceLost(
    () => document.querySelector<HTMLElement>(rowButton(task)) ?? firstPlace(),
  );

/** The first row, or "New task" when no row is left. */
const firstPlace = () =>
  document.querySelector<HTMLElement>(rowButton("")) ??
  document.querySelector<HTMLElement>("[data-new-task]");

export const focusNewTaskButton = () =>
  focusOnceLost(() => document.querySelector<HTMLElement>("[data-new-task]"));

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
      (was.wait ? null : firstPlace());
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
