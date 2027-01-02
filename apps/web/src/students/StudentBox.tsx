import { useEffect, useId, useState, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";

import { UnsavedPanelGuard } from "../components/SidePanel";
import { Drawer, DrawerContent } from "../components/ui/drawer";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";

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
  /** Something was typed or picked here: it is not lost without a question. */
  unsaved?: boolean;
  /** It is on its way to the server: leaving does not take it back. */
  sending?: boolean;
  children: ReactNode;
}) {
  const phone = useSidePanelVariant() === "phone";
  const [asking, setAsking] = useState(false);
  // The box opened at a button: the keyboard goes back there when it closes.
  const { anchor } = props;
  const opener = () =>
    (anchor?.matches("button")
      ? anchor
      : (anchor?.querySelector("button[aria-haspopup]") ??
        anchor?.querySelector("button"))) as HTMLElement | null | undefined;
  // For the sheet; the pop-up is told below.
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) opener()?.focus();
      });
    },
    // `opener` reads `anchor` only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [anchor],
  );
  const Box = phone ? PhoneBox : PopBox;
  return (
    <>
      <Box
        {...props}
        onAsk={() => setAsking(true)}
        finalFocus={() => opener() ?? true}
      />
      {!props.unsaved ? null : (
        // The arrows, another row and X leave the box and its words too.
        // Only while there are words: a router asks one question, the last
        // guard's, so an empty second box must not take it over.
        <UnsavedPanelGuard
          unsaved
          overlayClassName="z-1200"
          {...(props.sending && {
            title: "Leave while saving?",
            description:
              "This is still being saved. Leaving does not stop that.",
          })}
        />
      )}
      <BoxQuestion
        open={asking}
        sending={props.sending}
        onStay={() => setAsking(false)}
        onLeave={props.onClose}
      />
    </>
  );
}

/** Asked before what is typed or picked in a box is thrown away. */
export function BoxQuestion({
  open,
  sending,
  onStay,
  onLeave,
}: {
  open: boolean;
  sending?: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  return (
    <ConfirmActionModal
      id="student-box-unsaved"
      isOpen={open}
      onClose={onStay}
      onConfirm={onLeave}
      closeOnConfirm
      icon={WarningCircle}
      title={sending ? "Leave while saving?" : "Leave without saving?"}
      description={
        sending
          ? "This is still being saved. Leaving does not stop that."
          : "What you typed here is not saved yet. If you leave, it is lost."
      }
      cancelLabel="Stay"
      confirmLabel="Leave"
      pendingLabel="Leave"
      tone="danger"
      emphasis="cancel"
      overlayClassName="z-1200"
    />
  );
}

type BoxProps = Parameters<typeof StudentBox>[0] & {
  onAsk: () => void;
  finalFocus: () => HTMLElement | true;
};

function PhoneBox({
  title,
  onClose,
  busy,
  unsaved,
  onAsk,
  children,
}: BoxProps) {
  return (
    <Drawer
      open
      onOpenChange={(open, details) => {
        if (open) return;
        // Told so, a sheet that was swiped down comes back up.
        if (busy) details.cancel();
        else if (unsaved) {
          details.cancel();
          onAsk();
        } else onClose();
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

function PopBox({
  title,
  anchor,
  onClose,
  busy,
  unsaved,
  onAsk,
  finalFocus,
  children,
}: BoxProps) {
  const titleId = useId();
  const close = () => {
    // Refused, so the next Back is still this box's.
    if (busy) return false;
    if (unsaved) {
      onAsk();
      return false;
    }
    onClose();
  };
  useBackDismiss({ open: true, onDismiss: close });
  return (
    <PopoverPrimitive.Root
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (!unsaved) return void close();
        details.cancel();
        // A press or the focus going elsewhere just leaves the box and its
        // words in place; where that opens something else, the panel asks.
        if (details.reason === "escape-key") onAsk();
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
            finalFocus={finalFocus}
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
