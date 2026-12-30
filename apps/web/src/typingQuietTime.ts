import { isEditingShortcutTarget } from "./keyboardShortcuts";

/** How long single-key shortcuts stay off after someone was typing. */
const QUIET_MS = 2_000;

/** Controls that take plain keys themselves: a menu, a picker, a quiz. */
const KEY_OWNER_SELECTOR =
  "[role='menu'], [role='listbox'], [role='combobox'], [role='tree'], [role='grid'], [role='radiogroup'], [role='tablist'], [role='slider'], [data-quiz-stage]";

/** Chats puts keys typed with nothing focused into these message boxes. */
const CHAT_COMPOSER_SELECTOR = "#chat-composer, #whatsapp-composer";

let quietUntil = 0;

const startQuietTime = () => {
  quietUntil = performance.now() + QUIET_MS;
};

/** Whether someone typed, left the box they typed in or pressed Undo a moment ago. */
export const wasTypingJustNow = (): boolean => performance.now() < quietUntil;

const isTextBox = (target: EventTarget | null) =>
  isEditingShortcutTarget(target) &&
  !(
    target instanceof HTMLInputElement &&
    /^(radio|checkbox|range|file|color|button|submit)$/u.test(target.type)
  );

/** A key that would type a character, or an arrow with nothing focused. */
const isPlainKey = (event: KeyboardEvent) =>
  !event.ctrlKey &&
  !event.metaKey &&
  !event.altKey &&
  ((event.key.length === 1 && event.key !== " ") ||
    ((event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      event.target === document.body));

const isOwnedKey = (target: EventTarget | null) =>
  isEditingShortcutTarget(target) ||
  (target instanceof Element && Boolean(target.closest(KEY_OWNER_SELECTOR)));

/**
 * Keeps single-key shortcuts from taking what someone is typing. Pressing
 * Undo takes the cursor out of the box, so the next "2" of a price opened
 * another page. For two seconds after typing, leaving that text box or an undo,
 * a plain key reaches no shortcut, and each such key starts the wait again.
 * Shortcuts with Ctrl, ⌘ or Alt are meant, and always work.
 *
 * Installed before the app starts, so it runs ahead of every other listener.
 */
export function holdShortcutsWhileTyping() {
  // Leaving a box nothing was typed in (a picker's search) starts no wait.
  let typedInBox = false;
  window.addEventListener(
    "input",
    (event) => {
      if (!isTextBox(event.target)) return;
      typedInBox = true;
      startQuietTime();
    },
    true,
  );
  window.addEventListener(
    "focusout",
    (event) => {
      if (typedInBox && isTextBox(event.target)) startQuietTime();
      typedInBox = false;
    },
    true,
  );
  window.addEventListener(
    "click",
    (event) => {
      const button =
        event.target instanceof Element && event.target.closest("button");
      if (
        button &&
        /^(undo|redo)\b/iu.test(
          button.getAttribute("aria-label") ?? button.textContent.trim(),
        )
      )
        startQuietTime();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if ((event.ctrlKey || event.metaKey) && /^[zy]$/iu.test(event.key)) {
        startQuietTime();
        return;
      }
      if (!wasTypingJustNow() || !isPlainKey(event) || isOwnedKey(event.target))
        return;
      startQuietTime();
      // Still for Chats, whose message box takes it; the menu's numbers and
      // the search key ask wasTypingJustNow() themselves.
      if (document.querySelector(CHAT_COMPOSER_SELECTOR)) return;
      event.stopImmediatePropagation();
    },
    true,
  );
}
