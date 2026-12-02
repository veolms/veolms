/** Small controls the editor's panels share. */
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { EyedropperIcon as Eyedropper } from "@phosphor-icons/react/Eyedropper";
import { createContext, useContext, type ReactNode } from "react";

import { AppSlider } from "../../AppSlider";
import { cn } from "../../lib/utils";
import { useShortcutPlatform } from "../../useShortcutPlatform";
import { chatIconButton } from "../ChatControls";
import { COLOURS, SIZE_NAMES } from "./editorTools";

/**
 * How much room there is. Low: a phone on its side, or with its keyboard up
 * (then narrow too): panels take as few rows as they can. Narrow: a phone;
 * tight: a small one (under 350 px), where buttons are a size smaller still.
 */
export const EditorRoom = createContext({
  low: false,
  narrow: false,
  tight: false,
});

/** A tool button's size for the room there is. */
export function useButtonSize(): string | false {
  const { narrow, tight } = useContext(EditorRoom);
  return tight ? "size-8" : narrow && "size-9";
}

/**
 * No scrollbar on a row that scrolls sideways. Important (`!`), because the
 * app's own scrollbar style (styles/global/scrollbars.css) is outside
 * Tailwind's layers and so beats any class that is not: without it, phones
 * drew a bar under every row of the editor.
 */
export const hideScrollbar =
  "[scrollbar-width:none]! [&::-webkit-scrollbar]:hidden!";

/** A round tool button; `pressed` ones are on. */
export function ToolButton({
  label,
  shortcut,
  pressed,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  /** Shown with the label on hover ("Mod": Ctrl, or ⌘ on a Mac). */
  shortcut?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const mac = useShortcutPlatform() === "mac";
  const size = useButtonSize();
  return (
    <button
      type="button"
      aria-label={label}
      title={
        shortcut
          ? `${label} (${shortcut.replace("Mod+", mac ? "⌘" : "Ctrl+")})`
          : label
      }
      aria-pressed={pressed}
      disabled={disabled}
      // A text being typed keeps the caret (and a phone its keyboard).
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        chatIconButton,
        // A little smaller on a phone, so a panel's row fits its width.
        size,
        "disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-(--muted)",
        pressed &&
          "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-(--accent-ink) hover:bg-[color-mix(in_srgb,var(--accent)_26%,transparent)] hover:text-(--accent-ink)",
      )}
    >
      {children}
    </button>
  );
}

/** A panel under the picture: rows in the middle, as many as it needs. */
export function Panel({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const { low, narrow } = useContext(EditorRoom);
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex shrink-0 items-center justify-center border-t border-solid border-(--chat-line) px-3",
        low
          ? "gap-x-5 gap-y-1 py-1"
          : // One height for every tool, so the picture doesn't jump.
            "min-h-39 gap-2.5 py-2",
        // On its side there is room next to each other.
        low && !narrow
          ? "flex-row flex-wrap [&>*]:w-auto [&>label]:w-72 [&>label]:max-w-none"
          : "flex-col",
      )}
    >
      {children}
    </div>
  );
}

/**
 * One row of a panel, made of groups (PanelGroup). Too wide for the screen,
 * its groups go onto a second line, whole: nothing scrolls out of sight.
 * `scroll`: a strip of pictures (the filters) that slides sideways instead.
 */
export function PanelRow({
  children,
  className,
  scroll = false,
}: {
  children: ReactNode;
  className?: string;
  scroll?: boolean;
}) {
  const { narrow } = useContext(EditorRoom);
  if (scroll) {
    return (
      <div className="flex w-full max-w-full justify-center">
        <div
          className={cn(
            "flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain",
            hideScrollbar,
            className,
          )}
        >
          {children}
        </div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex w-full max-w-full flex-wrap items-center justify-center gap-y-1",
        narrow ? "gap-x-3" : "gap-x-0",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Buttons that belong together: kept on one line where they fit. */
export function PanelGroup({ children }: { children: ReactNode }) {
  const { narrow } = useContext(EditorRoom);
  return (
    <div
      className={cn(
        "flex max-w-full flex-wrap items-center justify-center",
        // Nine shapes in a row on a 360 px phone: their circles touch.
        narrow ? "gap-0" : "gap-0.5",
      )}
    >
      {children}
    </div>
  );
}

/** A line between groups; on a phone the room between them is enough. */
export function PanelDivider() {
  const { narrow } = useContext(EditorRoom);
  if (narrow) return null;
  return (
    <span
      aria-hidden="true"
      className="mx-1.5 h-6 w-px shrink-0 bg-(--chat-line-strong)"
    />
  );
}

/** A named slider with its value; double click puts it back. */
export function PanelSlider({
  label,
  value,
  min = 0,
  max = 100,
  rest,
  format = String,
  onChange,
  onEnd,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  /** Where a double click puts it. */
  rest?: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
  /** The finger lifted: the next change is a step of its own. */
  onEnd: () => void;
}) {
  return (
    <label className="flex w-full max-w-md min-w-0 items-center gap-2.5 sm:gap-3">
      <span className="w-17 shrink-0 sm:w-24 truncate text-[0.82rem] text-(--text-secondary)">
        {label}
      </span>
      <AppSlider
        className="min-w-0 flex-1"
        min={min}
        max={max}
        step={1}
        value={value}
        aria-label={label}
        aria-valuetext={format(value)}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onEnd}
        onKeyUp={onEnd}
        onBlur={onEnd}
        onDoubleClick={() => {
          if (rest === undefined) return;
          onChange(rest);
          onEnd();
        }}
      />
      <span
        aria-hidden="true"
        className="w-9 shrink-0 text-right sm:w-10 text-[0.8rem] text-(--muted) tabular-nums"
      >
        {format(value)}
      </span>
    </label>
  );
}

/** Ten colours and one of your own. */
export function ColourRow({
  value,
  onChange,
  onEnd,
}: {
  value: string;
  onChange: (color: string) => void;
  onEnd?: () => void;
}) {
  const own = !COLOURS.some((colour) => colour.value === value);
  // Eleven circles share the width: smaller on a narrow phone, never cut off.
  return (
    <div className="flex w-full max-w-sm items-center justify-center gap-1.5 px-0.5 py-1 sm:gap-2">
      {COLOURS.map((colour) => (
        <button
          key={colour.value}
          type="button"
          aria-label={colour.name}
          aria-pressed={value === colour.value}
          onClick={() => {
            onChange(colour.value);
            onEnd?.();
          }}
          className={cn(
            "flex aspect-square max-w-7 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full border border-solid border-(--chat-line-strong) p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)",
            value === colour.value &&
              "outline-2 outline-offset-2 outline-(--accent) outline-solid",
          )}
          style={{ backgroundColor: colour.value }}
        >
          {value === colour.value ? (
            <Check
              size={14}
              weight="bold"
              aria-hidden="true"
              style={{
                color:
                  colour.value === "#ffffff" || colour.value === "#ffd60a"
                    ? "#000"
                    : "#fff",
              }}
            />
          ) : null}
        </button>
      ))}
      <label
        title="Your own colour"
        className={cn(
          "relative flex aspect-square max-w-7 min-w-0 flex-1 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-solid border-(--chat-line-strong) text-white focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-(--accent)",
          own && "outline-2 outline-offset-2 outline-(--accent) outline-solid",
        )}
        style={{
          background: own
            ? value
            : "conic-gradient(#ff3b30, #ffd60a, #34c759, #30c8e0, #0a84ff, #af52de, #ff2d92, #ff3b30)",
        }}
      >
        <Eyedropper
          size={14}
          weight="bold"
          aria-hidden="true"
          className="drop-shadow-[0_0_2px_rgb(0_0_0/0.6)]"
        />
        <input
          type="color"
          aria-label="Your own colour"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => onEnd?.()}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}

/** The four widths of a line. */
export function SizeButtons({
  value,
  onChange,
}: {
  value: number;
  onChange: (size: number) => void;
}) {
  return (
    <>
      {SIZE_NAMES.map((name, i) => (
        <ToolButton
          key={name}
          label={name}
          pressed={value === i}
          onClick={() => onChange(i)}
        >
          <span
            aria-hidden="true"
            className="rounded-full bg-current"
            style={{ width: 5 + i * 5, height: 5 + i * 5 }}
          />
        </ToolButton>
      ))}
    </>
  );
}
