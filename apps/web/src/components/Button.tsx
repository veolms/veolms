import type { ButtonHTMLAttributes, Ref } from "react";

type ButtonMotion = "lift" | "static";

/**
 * `primary` is the screen's one main action, in the theme's main-button
 * colours (`--button-primary`); `quiet` the one beside it (Cancel, Close),
 * as the confirm dialogs draw it; `danger` a destructive action that is not
 * the main one; `helper` a secondary action that still reads as a button
 * ("Preview as learner", "New quiz"); `dangerOutline` a destructive action
 * drawn as a red outline ("Delete lab"); `resting` a main action with
 * nothing to do ("All saved"), drawn as plain words and never faded.
 */
export type ButtonVariant =
  "primary" | "quiet" | "danger" | "helper" | "dangerOutline" | "resting";

/**
 * `raised` gives the primary action its glow; `flat` drops it, for a
 * screen whose actions sit flush with the page (the Team page), as the
 * Analytics toolbar's do.
 */
type ButtonElevation = "raised" | "flat";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  motion?: ButtonMotion;
  variant?: ButtonVariant;
  elevation?: ButtonElevation;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * A button never moves under the pointer: hovering only shades its
 * background (each variant's `hover:bg-…`). `lift` raised it by 2px and
 * is kept as a name so callers need not change; it now means the same as
 * `static`.
 */
const motionClasses: Record<ButtonMotion, string> = {
  lift: "transition-[background-color,color,box-shadow] duration-150 motion-reduce:transition-none",
  static:
    "transition-[background-color,color,box-shadow] duration-150 motion-reduce:transition-none",
};

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    // A spinner inside takes the button's words colour: its own is the accent.
    "bg-(--button-primary) text-(--on-button-primary) hover:bg-(--button-primary-hover) [&_.animate-spin]:text-current",
  quiet:
    "bg-(--surface-strong) text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)",
  danger: "bg-rose-500/12 text-(--danger) hover:bg-rose-500/20",
  helper:
    "bg-(--button-helper) text-(--text) hover:bg-(--button-helper-hover) [&_svg]:text-(--button-helper-icon)",
  dangerOutline:
    "border border-solid border-(--danger) bg-transparent text-(--danger) hover:bg-[color-mix(in_srgb,var(--danger)_12%,transparent)]",
  resting: "bg-transparent text-(--text-secondary) cursor-default",
};

/** How a disabled button looks: faded, except `resting`, which is plain words. */
const disabledClasses: Record<ButtonVariant, string> = {
  primary: "disabled:opacity-55",
  quiet: "disabled:opacity-55",
  danger: "disabled:opacity-55",
  helper: "disabled:opacity-55",
  dangerOutline: "disabled:opacity-55",
  resting: "disabled:opacity-100",
};

/** The primary action's glow; the other variants have none. */
const raisedPrimaryClasses =
  "shadow-[0_7px_18px_color-mix(in_srgb,var(--accent-shadow)_48%,transparent)] hover:shadow-[0_9px_22px_color-mix(in_srgb,var(--accent-shadow)_58%,transparent)]";

interface ButtonClassNameOptions {
  variant?: ButtonVariant;
  elevation?: ButtonElevation;
  className?: string;
  motion?: ButtonMotion;
}

/**
 * The classes `Button` draws with, for a link that must look like a button
 * (a link that opens a page is a link, not a button).
 */
export function buttonClassName({
  variant = "primary",
  elevation = "raised",
  className = "",
  motion = "lift",
}: ButtonClassNameOptions = {}): string {
  const glow =
    variant === "primary" && elevation === "raised" ? raisedPrimaryClasses : "";
  return `inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold whitespace-nowrap no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:pointer-events-none ${disabledClasses[variant]} ${variantClasses[variant]} ${glow} ${motionClasses[motion]} ${className}`;
}

export function Button({
  className = "",
  motion = "lift",
  variant = "primary",
  elevation = "raised",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      data-control-radius-action
      data-button-motion={motion}
      className={buttonClassName({ variant, elevation, className, motion })}
    />
  );
}
