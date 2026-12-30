const EDITING_TARGET_SELECTOR =
  "input, textarea, select, [role='textbox'], [contenteditable]:not([contenteditable='false'])";

const INTERACTIVE_TARGET_SELECTOR =
  "button, a[href], input, textarea, select, [role='button'], [role='tab'], [role='option'], [role='radio'], [role='checkbox'], [role='listbox'], [tabindex]:not([tabindex='-1'])";

const NAVIGATION_OWNER_SELECTOR = [
  '[role="slider"]',
  '[role="separator"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="tab"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="checkbox"]',
].join(",");

/** Marks a link that answers Space itself, as a button does. */
const SPACE_ACTIVATED_SELECTOR = "[data-space-activates]";

const NATIVE_ACTIVATION_OWNER_SELECTOR = [
  "button",
  "[role='button']",
  SPACE_ACTIVATED_SELECTOR,
  "[role='menuitem']",
  "[role='menuitemradio']",
  "[role='menuitemcheckbox']",
  "[role='radio']",
  "[role='checkbox']",
].join(",");

const OWNED_NAVIGATION_CODES = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
]);

/**
 * Marks a layer over the page that owns the keyboard while it is open (a
 * full-screen picture viewer, say): a key pressed inside it never reaches a
 * player behind it, though the player listens on the window first.
 */
const SHORTCUTS_OFF_SELECTOR = "[data-video-player-shortcuts-off]";

export function isShortcutsOffTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element && Boolean(target.closest(SHORTCUTS_OFF_SELECTOR))
  );
}

export function isEditingShortcutTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest(EDITING_TARGET_SELECTOR))
  );
}

export function isInteractiveShortcutTarget(
  target: EventTarget | null,
  playerRoot: Element | null,
): boolean {
  if (!(target instanceof Element)) return false;
  const interactiveTarget = target.closest(INTERACTIVE_TARGET_SELECTOR);
  return Boolean(interactiveTarget && interactiveTarget !== playerRoot);
}

export function isOwnedNavigationShortcut(
  event: Pick<KeyboardEvent, "code" | "target">,
): boolean {
  return (
    OWNED_NAVIGATION_CODES.has(event.code) &&
    event.target instanceof Element &&
    Boolean(event.target.closest(NAVIGATION_OWNER_SELECTOR))
  );
}

/** Plain buttons (and links that act as one), which keep focus after a click. */
const CLICKED_BUTTON_SELECTOR = `button, [role='button'], ${SPACE_ACTIVATED_SELECTOR}`;

/**
 * The button the mouse or a finger last pressed. A button keeps the focus
 * after a click, so Space, which presses the focused button, pressed it
 * again: after a click on Mute, Space muted and unmuted the video instead
 * of pausing it (learner's report, 4 Dec 2026), and after a click in the
 * discussion it pressed that button again. Space goes to the video then,
 * as it does before any click. A button reached with Tab still answers
 * Space, for people who use the keyboard to move around.
 */
let pointerPressedButton: Element | null = null;

/**
 * Follows which button the mouse or a finger pressed last, and forgets it
 * when the keyboard moves the focus. Returns the function that stops it.
 */
export function trackPointerPressedButtons(
  target: Window | Document,
): () => void {
  const handlePointerDown = (event: Event) => {
    pointerPressedButton =
      event.target instanceof Element
        ? event.target.closest(CLICKED_BUTTON_SELECTOR)
        : null;
  };
  const handleKeyDown = (event: Event) => {
    if (event instanceof KeyboardEvent && event.key === "Tab") {
      pointerPressedButton = null;
    }
  };
  target.addEventListener("pointerdown", handlePointerDown, true);
  target.addEventListener("keydown", handleKeyDown, true);
  return () => {
    target.removeEventListener("pointerdown", handlePointerDown, true);
    target.removeEventListener("keydown", handleKeyDown, true);
    pointerPressedButton = null;
  };
}

function isNativeActivationShortcut(
  event: Pick<KeyboardEvent, "code" | "target">,
): boolean {
  if (
    event.code !== "Space" ||
    !(event.target instanceof Element) ||
    event.target.closest("[data-player-shortcut-surface]")
  ) {
    return false;
  }
  const owner = event.target.closest(NATIVE_ACTIVATION_OWNER_SELECTOR);
  if (!owner) return false;
  return !(
    pointerPressedButton &&
    owner === pointerPressedButton &&
    owner.matches(CLICKED_BUTTON_SELECTOR)
  );
}

export function shouldIgnorePlayerShortcut(
  event: KeyboardEvent,
  _playerRoot: Element | null,
): boolean {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    isShortcutsOffTarget(event.target) ||
    isEditingShortcutTarget(event.target) ||
    isNativeActivationShortcut(event) ||
    isOwnedNavigationShortcut(event)
  );
}
