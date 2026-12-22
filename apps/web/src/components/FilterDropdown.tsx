import { useEffect, type ComponentProps, type ReactNode } from "react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { dropClickOnListRow } from "../lib/pressOnListRow";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Drawer, DrawerContent, DrawerTitle } from "./ui/drawer";
import { useSidePanelVariant } from "./useSidePanelVariant";

export const filterTriggerClasses =
  "inline-flex h-11 min-w-0 cursor-pointer items-center gap-2 rounded-xl border-0 bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] px-3 text-sm font-semibold text-(--text) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_20%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) data-[open]:shadow-[inset_0_0_0_1px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_16%,transparent)]";

export interface FilterDropdownProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the button shows (its label, a dot). */
  trigger: ReactNode;
  /** Names the control for assistive tech and titles the phone sheet. */
  label: string;
  triggerClassName?: string;
  /** Hide the ▾ (for an icon-only button). */
  hideCaret?: boolean;
  disabled?: boolean;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  contentClassName?: string;
  finalFocus?: ComponentProps<typeof PopoverContent>["finalFocus"];
  children: ReactNode;
}

/**
 * A filter's button and what it opens: a dropdown under the button on a
 * tablet or a computer, a sheet from the bottom on a phone, where a
 * dropdown would be cramped.
 */
export function FilterDropdown({
  open,
  onOpenChange,
  trigger,
  label,
  triggerClassName = "",
  hideCaret = false,
  disabled = false,
  side = "bottom",
  align = "start",
  contentClassName = "",
  finalFocus,
  children,
}: FilterDropdownProps) {
  const phone = useSidePanelVariant() === "phone";
  const buttonContent = (
    <>
      {trigger}
      {!hideCaret && (
        <CaretDown
          size={13}
          weight="bold"
          aria-hidden="true"
          className="ml-auto shrink-0 text-(--muted)"
        />
      )}
    </>
  );

  // The popover closes on the click, after the list row under it has already
  // opened. So a press on a row closes it here, and that is all it does.
  useEffect(() => {
    if (!open || phone) return undefined;
    const closeFromRow = (event: PointerEvent) => {
      if (dropClickOnListRow(event)) onOpenChange(false);
    };
    window.addEventListener("pointerdown", closeFromRow, true);
    return () => window.removeEventListener("pointerdown", closeFromRow, true);
  }, [open, phone, onOpenChange]);

  if (phone) {
    return (
      <>
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-open={open ? "" : undefined}
          onClick={() => onOpenChange(true)}
          className={`${filterTriggerClasses} disabled:pointer-events-none disabled:opacity-45 ${triggerClassName}`}
        >
          {buttonContent}
        </button>
        <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
          <DrawerContent
            aria-label={label}
            finalFocus={finalFocus}
            className="bg-(--surface) data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-2.5rem)]"
          >
            <DrawerTitle className="sr-only">{label}</DrawerTitle>
            <div className="flex min-h-0 flex-1 flex-col pb-(--app-inset-bottom)">
              {children}
            </div>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        disabled={disabled}
        aria-label={label}
        className={`${filterTriggerClasses} disabled:pointer-events-none disabled:opacity-45 ${triggerClassName}`}
      >
        {buttonContent}
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        finalFocus={finalFocus}
        // Clipped, not `overflow: hidden`: a hidden box can still be scrolled
        // by focus (a checkbox low in the list, ticked), and stayed shifted
        // with its search box off the top, out of the user's reach.
        className={`flex max-w-[calc(100vw-1rem)] flex-col overflow-clip ${contentClassName}`}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
