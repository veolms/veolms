import type { Dispatch, SetStateAction, RefObject } from "react";
import { flushSync } from "react-dom";
import {
  applyWithThemeViewTransition,
  skipActiveThemeViewTransitions,
} from "../themeViewTransition";
import { ensureAcademyPaletteStylesheets } from "../academyPaletteStyles";
import {
  getCustomThemeAccountGeneration,
  getCustomThemeAccountId,
  getThemeActionGeneration,
  isCustomThemeAccountCurrent,
  isCustomThemeActionCurrent,
  resumeCustomTheme,
  suspendCustomTheme,
} from "../../custom-themes/customThemeRuntime";
import type { ThemeRevealOrigin } from "../themeViewTransition";
import type { ThemePreference, AppearanceOption } from "../academyShellTypes";

export interface UsePalettePreviewArgs {
  setTheme: Dispatch<SetStateAction<ThemePreference>>;
  academyTheme: string;
  palettePreviewTheme: string | null;
  setPalettePreviewTheme: Dispatch<SetStateAction<string | null>>;
  displayedAcademyTheme: string;
  setPaletteMenu: Dispatch<SetStateAction<boolean>>;
  paletteMenuSource: "appearance" | "theme";
  setPaletteMenuSource: Dispatch<SetStateAction<"appearance" | "theme">>;
  setReadingModeMenu: Dispatch<SetStateAction<"desktop" | "mobile" | null>>;
  setMobilePaletteMenu: Dispatch<SetStateAction<boolean>>;
  paletteStyleRequestRef: RefObject<number>;
  paletteSelectionRequestRef: RefObject<number>;
  paletteSelectionPendingRef: RefObject<boolean>;
  revertPalettePreviewRef: RefObject<
    ((origin?: ThemeRevealOrigin) => void) | null
  >;
  activateAppearanceOptionRef: RefObject<
    | ((
        option: AppearanceOption,
        mobile?: boolean,
        source?: "appearance" | "theme",
      ) => void)
    | null
  >;
  appearanceModeTriggerRef: RefObject<HTMLButtonElement | null>;
  paletteTriggerRef: RefObject<HTMLButtonElement | null>;
  mobileAppearanceModeTriggerRef: RefObject<HTMLButtonElement | null>;
  mobilePaletteTriggerRef: RefObject<HTMLButtonElement | null>;
  commitPalette: (nextTheme: string) => void;
  changePalette: (nextTheme: string, origin?: ThemeRevealOrigin) => void;
}

export interface UsePalettePreviewResult {
  previewAcademyTheme: (themeId: string, origin?: ThemeRevealOrigin) => void;
  confirmDesktopPaletteTheme: (themeId: string) => void;
  cancelDesktopPalettePreview: (origin?: ThemeRevealOrigin) => void;
  confirmMobilePaletteTheme: (themeId: string) => void;
  cancelMobilePalettePreview: (origin?: ThemeRevealOrigin) => void;
  activateAppearanceOption: (
    option: AppearanceOption,
    mobile?: boolean,
    source?: "appearance" | "theme",
  ) => void;
}

export function usePalettePreview({
  setTheme,
  academyTheme,
  palettePreviewTheme,
  setPalettePreviewTheme,
  displayedAcademyTheme,
  setPaletteMenu,
  paletteMenuSource,
  setPaletteMenuSource,
  setReadingModeMenu,
  setMobilePaletteMenu,
  paletteStyleRequestRef,
  paletteSelectionRequestRef,
  paletteSelectionPendingRef,
  revertPalettePreviewRef,
  activateAppearanceOptionRef,
  appearanceModeTriggerRef,
  paletteTriggerRef,
  mobileAppearanceModeTriggerRef,
  mobilePaletteTriggerRef,
  commitPalette,
  changePalette,
}: UsePalettePreviewArgs): UsePalettePreviewResult {
  const previewAcademyTheme = (themeId: string, origin?: ThemeRevealOrigin) => {
    // A custom theme paints inline tokens that would hide the previewed
    // built-in palette. Take it off the screen only once the preview can be
    // shown: a failed or superseded load must keep the custom theme in place.
    // The selection is kept and put back if the preview is cancelled. Bind
    // the delayed stylesheet and transition to the account and action that
    // started them, so a preview picked by one account cannot paint for the
    // next one.
    const requestId = ++paletteStyleRequestRef.current;
    const accountId = getCustomThemeAccountId();
    const accountGeneration = getCustomThemeAccountGeneration();
    const actionGeneration = getThemeActionGeneration();
    const isCurrentPreview = () =>
      paletteStyleRequestRef.current === requestId &&
      isCustomThemeAccountCurrent(accountId, accountGeneration);
    // No transition when the previewed theme already matches the displayed
    // one; keyboard previews carry the focused swatch's center and pointer
    // previews carry the pointer position as the reveal origin.
    if (themeId === displayedAcademyTheme) {
      suspendCustomTheme({
        expectedAccountId: accountId,
        expectedAccountGeneration: accountGeneration,
        expectedGeneration: actionGeneration,
      });
      setPalettePreviewTheme(themeId);
      return;
    }
    void ensureAcademyPaletteStylesheets(themeId)
      .then(() => {
        if (!isCurrentPreview()) return;
        if (!isCustomThemeActionCurrent(actionGeneration)) return;
        suspendCustomTheme({
          expectedAccountId: accountId,
          expectedAccountGeneration: accountGeneration,
          expectedGeneration: actionGeneration,
        });
        const previewGeneration = getThemeActionGeneration();
        applyWithThemeViewTransition(
          () => {
            if (!isCurrentPreview()) return;
            if (!isCustomThemeActionCurrent(previewGeneration)) return;
            flushSync(() => {
              setPalettePreviewTheme(themeId);
              commitPalette(themeId);
            });
          },
          "palette",
          origin,
        );
      })
      .catch(() => undefined);
  };

  // Reverts an unconfirmed keyboard preview back to the committed theme.
  // Only the revert (previewed theme differing from the committed one)
  // runs a transition; otherwise clearing the preview changes nothing
  // displayed and stays silent. Keyboard Escape carries the focused
  // swatch's center; other dismissals pass nothing for the corner
  // fallback.
  const revertPalettePreview = (origin?: ThemeRevealOrigin) => {
    // Cancelling a preview invalidates a pending preview load, never the
    // confirmed selection that is still loading its own stylesheet.
    paletteStyleRequestRef.current += 1;
    if (paletteSelectionPendingRef.current) {
      // The confirmed choice owns the palette until it commits; a menu close
      // or hidden controls must not paint the old theme back over it.
      return;
    }
    const accountId = getCustomThemeAccountId();
    const accountGeneration = getCustomThemeAccountGeneration();
    const isCurrentAccount = () =>
      isCustomThemeAccountCurrent(accountId, accountGeneration);
    if (!palettePreviewTheme || palettePreviewTheme === academyTheme) {
      setPalettePreviewTheme(null);
      // The built-in palette was already on screen; a still-selected custom
      // theme only needs painting again.
      resumeCustomTheme({
        expectedAccountId: accountId,
        expectedAccountGeneration: accountGeneration,
      });
      return;
    }
    const committedTheme = academyTheme;
    applyWithThemeViewTransition(
      () => {
        if (!isCurrentAccount()) return;
        flushSync(() => {
          setPalettePreviewTheme(null);
          commitPalette(committedTheme);
          // Paint the still-selected custom theme again in the same commit
          // the preview is reverted in.
          resumeCustomTheme({
            expectedAccountId: accountId,
            expectedAccountGeneration: accountGeneration,
          });
        });
      },
      "palette",
      origin,
    );
  };
  revertPalettePreviewRef.current = revertPalettePreview;

  const focusPaletteTrigger = (trigger: HTMLButtonElement | null) => {
    window.setTimeout(() => trigger?.focus({ preventScroll: true }), 0);
  };

  const confirmDesktopPaletteTheme = (themeId: string) => {
    changePalette(themeId);
    setPaletteMenu(false);
    focusPaletteTrigger(
      paletteMenuSource === "appearance"
        ? appearanceModeTriggerRef.current
        : paletteTriggerRef.current,
    );
  };

  const cancelDesktopPalettePreview = (origin?: ThemeRevealOrigin) => {
    revertPalettePreview(origin);
    setPaletteMenu(false);
    focusPaletteTrigger(
      paletteMenuSource === "appearance"
        ? appearanceModeTriggerRef.current
        : paletteTriggerRef.current,
    );
  };

  const confirmMobilePaletteTheme = (themeId: string) => {
    changePalette(themeId);
    setMobilePaletteMenu(false);
    focusPaletteTrigger(
      paletteMenuSource === "appearance"
        ? mobileAppearanceModeTriggerRef.current
        : mobilePaletteTriggerRef.current,
    );
  };

  const cancelMobilePalettePreview = (origin?: ThemeRevealOrigin) => {
    revertPalettePreview(origin);
    setMobilePaletteMenu(false);
    focusPaletteTrigger(
      paletteMenuSource === "appearance"
        ? mobileAppearanceModeTriggerRef.current
        : mobilePaletteTriggerRef.current,
    );
  };

  const activateAppearanceOption = (
    option: AppearanceOption,
    mobile = false,
    source: "appearance" | "theme" = "theme",
  ) => {
    setReadingModeMenu(null);
    if (option === "theme") {
      if (document.documentElement.dataset.themeTransition) {
        skipActiveThemeViewTransitions();
      }
      setPaletteMenuSource(source);
      if (mobile) setMobilePaletteMenu(true);
      else setPaletteMenu(true);
      return;
    }
    setTheme(option);
    revertPalettePreview();
    if (mobile) setMobilePaletteMenu(false);
    else setPaletteMenu(false);
  };
  activateAppearanceOptionRef.current = activateAppearanceOption;
  return {
    previewAcademyTheme,
    confirmDesktopPaletteTheme,
    cancelDesktopPalettePreview,
    confirmMobilePaletteTheme,
    cancelMobilePalettePreview,
    activateAppearanceOption,
  };
}
