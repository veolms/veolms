import type { ThemeRevealOrigin } from "../shell/themeViewTransition";
import type { CustomThemeSnapshot } from "./customThemeStorage";
import type { ThemeMode } from "./themeKit";
import { forcedThemeMode } from "./themeKit";
import { getActiveCustomThemeSnapshot } from "./customThemeStore";

export interface CustomThemeApplyOptions {
  /** Animate only a committed change, after the backend has accepted a save. */
  animate?: boolean;
  origin?: ThemeRevealOrigin;
  /**
   * Only apply when no newer theme choice was made since this value was
   * claimed. A save response that arrives after a palette choice is discarded;
   * a preview in between does not count.
   */
  expectedGeneration?: number;
}

export interface ResumeCustomThemeOptions {
  /**
   * Count the call as a theme action even when no preview suspended the
   * theme, so restoring an account invalidates any pending save.
   */
  invalidate?: boolean;
}

interface CustomThemeActuator {
  activate: (
    snapshot: CustomThemeSnapshot,
    options: CustomThemeApplyOptions | undefined,
    generation: number,
  ) => void;
  deactivate: (options?: CustomThemeApplyOptions, generation?: number) => void;
  /** Take the painted theme off the screen but keep it selected. */
  suspend: () => void;
  /** Paint the still-selected theme again after a preview. */
  resume: () => void;
}

let actuator: CustomThemeActuator | null = null;
/**
 * Each theme action (apply, clear, preview) claims a new token. Animated
 * commits and in-flight saves compare their token so a stale answer cannot
 * paint over a later choice.
 */
let themeActionGeneration = 0;
/**
 * Counts only lasting theme choices (apply, clear, account restore), never
 * previews: a palette the learner clicked must still commit when they preview
 * another one while its stylesheet loads.
 */
let themeChoiceGeneration = 0;
/**
 * A palette preview takes the custom theme off the screen while keeping it
 * selected. Suspended means selected but not painted, so a device light/dark
 * change must not paint it over the preview, and the preview follows the
 * account's own appearance rather than the theme's forced mode.
 */
let suspended = false;

export function registerCustomThemeActuator(
  next: CustomThemeActuator,
): () => void {
  actuator = next;
  return () => {
    if (actuator === next) actuator = null;
  };
}

export function isThemeChoiceCurrent(generation: number): boolean {
  return generation === themeChoiceGeneration;
}

export function isCustomThemeActionCurrent(generation: number): boolean {
  return generation === themeActionGeneration;
}

/**
 * Claims a new theme choice without painting anything, so whatever was chosen
 * before (a palette still loading, a save still running) becomes stale as soon
 * as the learner chooses again. Returns the token for `isThemeChoiceCurrent`.
 */
export function claimThemeChoice(): number {
  themeActionGeneration += 1;
  themeChoiceGeneration += 1;
  return themeChoiceGeneration;
}

/** Returns false when a newer theme action already superseded this apply. */
export function activateCustomTheme(
  snapshot: CustomThemeSnapshot,
  options: CustomThemeApplyOptions = {},
): boolean {
  if (
    options.expectedGeneration !== undefined &&
    !isThemeChoiceCurrent(options.expectedGeneration)
  ) {
    return false;
  }
  // Applying a theme ends any palette preview that was on screen.
  suspended = false;
  claimThemeChoice();
  actuator?.activate(snapshot, options, themeActionGeneration);
  return true;
}

export function deactivateCustomTheme(options?: CustomThemeApplyOptions): void {
  // Leaving the custom theme also ends a preview it was suspended for.
  suspended = false;
  claimThemeChoice();
  actuator?.deactivate(options, themeActionGeneration);
}

export function suspendCustomTheme(): void {
  suspended = true;
  themeActionGeneration += 1;
  actuator?.suspend();
}

export function resumeCustomTheme(
  options: ResumeCustomThemeOptions = {},
): void {
  const wasSuspended = suspended;
  suspended = false;
  // Closing an untouched palette menu calls this without a preview to undo.
  // That is not a theme action, so it must not invalidate a pending save.
  if (!wasSuspended && !options.invalidate) return;
  if (options.invalidate) themeChoiceGeneration += 1;
  themeActionGeneration += 1;
  actuator?.resume();
}

/**
 * Repaints a still-painted theme for a new resolved mode. A palette preview
 * has taken the theme off the screen on purpose, so a device light/dark
 * change must not paint it over the preview.
 */
export function repaintCustomTheme(): void {
  if (suspended) return;
  actuator?.resume();
}

/** Whether a palette preview has taken the theme off the screen. */
export function isCustomThemeSuspended(): boolean {
  return suspended;
}

/** The mode a one-variant active theme forces, for the shell's mode effect. */
export function getForcedCustomThemeMode(): ThemeMode | null {
  // While a palette preview is on screen, the account's own appearance
  // applies: the previewed built-in palette must not inherit the suspended
  // theme's forced mode.
  if (suspended) return null;
  const snapshot = getActiveCustomThemeSnapshot();
  return snapshot ? forcedThemeMode(snapshot.document) : null;
}
