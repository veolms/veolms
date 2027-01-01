import type { FocusEvent, KeyboardEvent } from "react";

const TAB_SELECTOR = '[role="tab"]:not([disabled])';

/**
 * Keeps keyboard-focused tabs visible without moving a control underneath an
 * active pointer. Scrolling a partially clipped tab during pointer focus can
 * cancel the pointer's first click, which makes touch controls feel like they
 * require two taps.
 */
export function scrollKeyboardFocusedTabIntoView(
  event: FocusEvent<HTMLElement>,
) {
  if (!event.currentTarget.matches(":focus-visible")) return;
  event.currentTarget.scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
}

/**
 * Applies the WAI-ARIA tablist keyboard model to an existing tab (a button,
 * or a link where each tab is its own address).
 * Selection remains owned by each feature through its normal click handler.
 */
export function handleRovingTabKeyDown(event: KeyboardEvent<HTMLElement>) {
  const { key } = event;
  if (
    key !== "ArrowLeft" &&
    key !== "ArrowRight" &&
    key !== "ArrowUp" &&
    key !== "ArrowDown" &&
    key !== "Home" &&
    key !== "End"
  )
    return;

  const tablist = event.currentTarget.closest<HTMLElement>('[role="tablist"]');
  if (!tablist) return;
  const tabs = [...tablist.querySelectorAll<HTMLElement>(TAB_SELECTOR)];
  const currentIndex = tabs.indexOf(event.currentTarget);
  if (currentIndex < 0 || tabs.length === 0) return;

  event.preventDefault();
  const nextIndex =
    key === "Home"
      ? 0
      : key === "End"
        ? tabs.length - 1
        : (currentIndex +
            (key === "ArrowRight" || key === "ArrowDown" ? 1 : -1) +
            tabs.length) %
          tabs.length;
  const nextTab = tabs[nextIndex];
  nextTab?.focus({ preventScroll: true });
  nextTab?.click();
}

const RADIO_SELECTOR = '[role="radio"]:not([disabled])';

/**
 * The WAI-ARIA radio group keyboard model for a group of `radio` buttons
 * (a set of choices drawn as buttons or tiles): the arrow keys move to the
 * next or previous choice and pick it; Home and End go to the first and
 * last. The group gives only the checked radio `tabIndex={0}`, the rest
 * `-1`, so Tab enters and leaves the group in one step.
 */
export function handleRovingRadioKeyDown(event: KeyboardEvent<HTMLElement>) {
  const { key } = event;
  if (
    key !== "ArrowLeft" &&
    key !== "ArrowRight" &&
    key !== "ArrowUp" &&
    key !== "ArrowDown" &&
    key !== "Home" &&
    key !== "End"
  )
    return;

  const group = event.currentTarget.closest<HTMLElement>('[role="radiogroup"]');
  if (!group) return;
  const radios = [...group.querySelectorAll<HTMLElement>(RADIO_SELECTOR)];
  const currentIndex = radios.indexOf(event.currentTarget);
  if (currentIndex < 0) return;

  event.preventDefault();
  const nextIndex =
    key === "Home"
      ? 0
      : key === "End"
        ? radios.length - 1
        : (currentIndex +
            (key === "ArrowRight" || key === "ArrowDown" ? 1 : -1) +
            radios.length) %
          radios.length;
  const next = radios[nextIndex];
  next?.focus();
  next?.click();
}
