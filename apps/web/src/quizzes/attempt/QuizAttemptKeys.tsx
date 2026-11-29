import { useEffect, useRef } from "react";
import {
  claimNumberKeys,
  getNumberShortcutIndex,
} from "../../keyboardShortcuts";

interface QuizAttemptKeysProps {
  /** Options on the question on screen; zero for a written answer. */
  optionCount: number;
  /** The question on screen is the last one: Enter hands the quiz in. */
  isLast: boolean;
  /** Time is up, the submit dialog is open, or the quiz is being handed in. */
  disabled: boolean;
  onPick(index: number): void;
  onNext(): void;
  onPrevious(): void;
  onSubmit(): void;
}

const OPTION_LETTERS = "abcdefghi";

/**
 * Where a key press is typing or belongs to something else on top: a text
 * box, a select, an editable area, or a dialog. Narrower than
 * `isEditingShortcutTarget`, because the options' own radio buttons and
 * checkboxes are inputs too, and the keys must still work once one of them
 * was clicked.
 */
function isIgnoredTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  if (target.closest("[role='dialog']")) return true;
  if (target instanceof HTMLInputElement) {
    return target.type !== "radio" && target.type !== "checkbox";
  }
  return Boolean(
    target.closest(
      "textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']",
    ),
  );
}

/**
 * The keyboard for a quiz attempt: 1-9 or A-I pick an option, Enter moves on
 * (or hands the quiz in from the last question), and the left and right
 * arrows move between questions.
 *
 * Mounted only while an attempt is on screen. While it is, the quiz has the
 * number keys, so the sidebar's pages move to Alt+1-9 with them; on the
 * result screen they are the sidebar's again. Shift is left alone: Shift+C,
 * Shift+N and Shift+P belong to the lesson player behind the quiz.
 */
export function QuizAttemptKeys({
  optionCount,
  isLast,
  disabled,
  onPick,
  onNext,
  onPrevious,
  onSubmit,
}: QuizAttemptKeysProps): null {
  useEffect(() => claimNumberKeys("quiz"), []);

  // The latest props, read by one listener that stays put.
  const latest = useRef({
    optionCount,
    isLast,
    disabled,
    onPick,
    onNext,
    onPrevious,
    onSubmit,
  });
  latest.current = {
    optionCount,
    isLast,
    disabled,
    onPick,
    onNext,
    onPrevious,
    onSubmit,
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const keys = latest.current;
      if (keys.disabled || event.defaultPrevented || event.isComposing) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        return;
      }
      if (isIgnoredTarget(event.target)) return;

      const digitIndex = getNumberShortcutIndex(event);
      const letterIndex =
        event.key.length === 1
          ? OPTION_LETTERS.indexOf(event.key.toLowerCase())
          : -1;
      const optionIndex = digitIndex ?? (letterIndex < 0 ? null : letterIndex);
      if (optionIndex !== null) {
        if (optionIndex < keys.optionCount) {
          event.preventDefault();
          keys.onPick(optionIndex);
        }
        return;
      }

      if (event.key === "Enter") {
        if (
          event.target instanceof Element &&
          event.target.closest("button, a")
        ) {
          return;
        }
        event.preventDefault();
        if (keys.isLast) keys.onSubmit();
        else keys.onNext();
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        // Also keeps a focused radio group from moving its own choice.
        event.preventDefault();
        if (event.key === "ArrowLeft") keys.onPrevious();
        else keys.onNext();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return null;
}
