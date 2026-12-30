import { useId, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { Drawer, DrawerContent } from "../components/ui/drawer";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { useBackDismiss } from "../navigation/useBackDismiss";

/**
 * A small box over the side panel, at the button or card it belongs to; a
 * sheet from the bottom on a phone. It lies over what is there: nothing moves.
 */
export function StudentBox(props: {
  title: string;
  /** What the box sits at. */
  anchor: Element | null;
  onClose: () => void;
  /** Something is under way whose answer shows here: it can't be put away. */
  busy?: boolean;
  children: ReactNode;
}) {
  return useSidePanelVariant() === "phone" ? (
    <PhoneBox {...props} />
  ) : (
    <PopBox {...props} />
  );
}

type BoxProps = Parameters<typeof StudentBox>[0];

function PhoneBox({ title, onClose, busy, children }: BoxProps) {
  return (
    <Drawer
      open
      onOpenChange={(open, details) => {
        if (open) return;
        // Told so, a sheet that was swiped down comes back up.
        if (busy) details.cancel();
        else onClose();
      }}
      showSwipeHandle
    >
      <DrawerContent aria-label={title} className="bg-(--surface)">
        <div className="min-h-0 overflow-y-auto">
          <h2 className="m-0 px-4 pt-2 pb-1 text-base font-bold break-words text-(--text)">
            {title}
          </h2>
          {children}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function PopBox({ title, anchor, onClose, busy, children }: BoxProps) {
  const titleId = useId();
  const close = () => {
    // Refused, so the next Back is still this box's.
    if (busy) return false;
    onClose();
  };
  useBackDismiss({ open: true, onDismiss: close });
  return (
    <PopoverPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          className="isolate z-1100 outline-none"
          anchor={anchor}
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          // Short of room below, it slides up over its card as drawn, never
          // jumps above it over the panel's top bar.
          collisionAvoidance={{ side: "shift", align: "shift" }}
        >
          <PopoverPrimitive.Popup
            aria-labelledby={titleId}
            className="max-h-(--available-height) w-88 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-(--border) bg-(--surface) text-(--text) shadow-[0_18px_48px_rgb(0_0_0/0.35)] outline-none"
          >
            <h2
              id={titleId}
              className="m-0 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3 text-sm font-bold break-words"
            >
              {title}
            </h2>
            {children}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export const boxFooterClasses =
  "flex items-center justify-end gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3";
export const boxQuietClasses =
  "inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent px-3 text-sm font-semibold text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-60";
export const boxMainClasses =
  "inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-(--accent) px-4 text-sm font-bold text-(--on-accent) hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-60";
export const boxFieldClasses =
  "min-h-11 w-full rounded-xl border-0 bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] px-3 text-sm text-(--text) placeholder-(--muted) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_12%,transparent)] outline-none transition-shadow focus:shadow-[inset_0_0_0_1px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_16%,transparent)] aria-invalid:shadow-[inset_0_0_0_1px_var(--danger)]";
export const boxDangerClasses = `${boxMainClasses} bg-rose-600! text-white!`;
