import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentType, MouseEvent } from "react";
import type { LessonCardActionProps } from "@veolms/web-core";
import { DropdownMenuItem } from "../components/ui/dropdown-menu";

/** The words a plugin's button gives itself, for the row it sits in. */
function buttonLabel(button: HTMLElement | null): string {
  if (!button) return "";
  return (
    button.getAttribute("aria-label") ??
    button.getAttribute("title") ??
    button.textContent ??
    ""
  ).trim();
}

/**
 * A plugin's own button (a download, say), drawn as a row of the lesson
 * card's More menu. The plugin's button stays the one that acts: its icon
 * leads the row, the row reads its words, and pressing the row anywhere, or
 * Enter on it, presses the button. The menu stays open, so whatever the
 * button shows next (its progress, a dialog) is in sight.
 *
 * The button is hidden from assistive tech and from Tab: the row is the one
 * item there, named after the button.
 */
export function LessonCardPluginButtonItem({
  Action,
  actionProps,
  onEmptyChange,
}: {
  Action: ComponentType<LessonCardActionProps>;
  actionProps: LessonCardActionProps;
  /** Told when the button draws no words and no icon (the row is then not drawn). */
  onEmptyChange?: (empty: boolean) => void;
}) {
  const slotRef = useRef<HTMLSpanElement>(null);
  const [label, setLabel] = useState("");
  const [empty, setEmpty] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const onEmptyChangeRef = useRef(onEmptyChange);
  useLayoutEffect(() => {
    onEmptyChangeRef.current = onEmptyChange;
  });
  useLayoutEffect(() => {
    onEmptyChangeRef.current?.(empty);
  }, [empty]);

  useLayoutEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;
    const sync = () => {
      const button = slot.querySelector<HTMLElement>("button, a[href]");
      for (const focusable of slot.querySelectorAll<HTMLElement>(
        "button, a[href], input, select, textarea, [tabindex]",
      )) {
        if (focusable.tabIndex !== -1) focusable.tabIndex = -1;
      }
      const words = buttonLabel(button);
      setLabel(words);
      setDisabled(Boolean(button?.matches(":disabled")));
      setEmpty(!words && !slot.querySelector("svg, img"));
    };
    sync();
    // The button may say something else as it works ("Downloading…").
    const observer = new MutationObserver(sync);
    observer.observe(slot, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-label", "title", "disabled"],
    });
    return () => observer.disconnect();
  }, []);

  const pressButton = (event: MouseEvent<HTMLElement>) => {
    const slot = slotRef.current;
    const target = event.target as Node;
    // A click inside the button itself is the button's; one bubbled up from
    // a dialog the plugin opened (React passes those through its tree) is
    // not a press of the row.
    if (!slot || !event.currentTarget.contains(target)) return;
    const button = slot.querySelector<HTMLElement>("button, a[href]");
    if (!button || button.contains(target)) return;
    button.click();
  };

  return (
    <DropdownMenuItem
      closeOnClick={false}
      onClick={pressButton}
      aria-label={label || undefined}
      hidden={empty}
      disabled={empty || disabled}
    >
      <span ref={slotRef} aria-hidden="true" className="contents">
        <Action {...actionProps} />
      </span>
      <span className="min-w-0 truncate">{label}</span>
    </DropdownMenuItem>
  );
}
