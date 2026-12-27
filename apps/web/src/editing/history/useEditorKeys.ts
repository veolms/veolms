import { useEffect, useRef } from "react";

export interface UseEditorKeysOptions {
  /** True while a page with one Save is on screen (its keys are on). */
  isActive: () => boolean;
  /** Returns true while a confirmation modal or dialog is open. */
  isBlocked: () => boolean;
  onUndo: () => void | Promise<void>;
  onRedo: () => void | Promise<void>;
  onSave: () => void | Promise<void>;
}

/** True when any modal dialog is open on screen. */
function isAnyModalDialogOpen(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.querySelector(
      '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
    ) !== null
  );
}

/** Inputs whose text a person types (and the browser can undo). */
const TEXT_INPUT_TYPES = new Set([
  "",
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "number",
]);

const EDITABLE_SELECTOR =
  'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], .cm-editor';

/**
 * A box with its own undo that the page history does not track: no
 * `[data-edit-path]` around it (a search box, Edit course before it has one
 * Save, a "Try as student" code box). Its own undo keeps the keys. A
 * tracked box (`data-edit-path`) has no history of its own that the page
 * wants (plan, Review Focus 3): the page takes the keys there.
 */
function keepsNativeUndo(target: EventTarget | null): boolean {
  const element =
    target instanceof Element
      ? target
      : typeof document !== "undefined"
        ? document.activeElement
        : null;
  const editable = element?.closest(EDITABLE_SELECTOR);
  if (!editable) return false;
  if (
    editable instanceof HTMLInputElement &&
    !TEXT_INPUT_TYPES.has(editable.type)
  ) {
    return false;
  }
  return editable.closest("[data-edit-path]") === null;
}

/**
 * Captures editor shortcuts on `window` before any input, TipTap, or
 * CodeMirror listener handles them, while a page with one Save is shown:
 * - Ctrl/Cmd+Z -> page undo
 * - Ctrl/Cmd+Shift+Z or Ctrl+Y -> page redo
 * - Ctrl/Cmd+S -> page save
 * - `beforeinput` `historyUndo` / `historyRedo` (browser Edit > Undo)
 * Undo and redo inside a box the page does not track stay that box's own.
 */
export function useEditorKeys({
  isActive,
  isBlocked,
  onUndo,
  onRedo,
  onSave,
}: UseEditorKeysOptions): void {
  const latest = useRef({ isActive, isBlocked, onUndo, onRedo, onSave });
  latest.current = { isActive, isBlocked, onUndo, onRedo, onSave };

  useEffect(() => {
    const blocked = () =>
      !latest.current.isActive() ||
      latest.current.isBlocked() ||
      isAnyModalDialogOpen();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || blocked()) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

      const key = event.key.toLowerCase();
      const isUndo = key === "z" && !event.shiftKey;
      const isRedo =
        (key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey);
      if ((isUndo || isRedo) && keepsNativeUndo(event.target)) return;
      if (isUndo) {
        event.preventDefault();
        event.stopPropagation();
        void latest.current.onUndo();
        return;
      }
      if (isRedo) {
        event.preventDefault();
        event.stopPropagation();
        void latest.current.onRedo();
        return;
      }
      if (key === "s" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        void latest.current.onSave();
      }
    };

    const onBeforeInput = (event: InputEvent) => {
      if (event.defaultPrevented || blocked()) return;
      if (
        event.inputType !== "historyUndo" &&
        event.inputType !== "historyRedo"
      ) {
        return;
      }
      if (keepsNativeUndo(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.inputType === "historyUndo") void latest.current.onUndo();
      else void latest.current.onRedo();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("beforeinput", onBeforeInput, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("beforeinput", onBeforeInput, true);
    };
  }, []);
}
