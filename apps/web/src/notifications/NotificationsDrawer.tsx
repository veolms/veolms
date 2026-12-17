import { useEffect, useRef } from "react";
import { SlideOverFrame } from "../components/SlideOverPanel";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { NotificationsPanel } from "./NotificationsPanel";
import { markReopenNotificationsOnBack } from "./reopenOnBack";

export interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (destination: string) => void;
  setNotice?: (message: string) => void;
}

/**
 * The bell's notifications, sliding in from the right over the page: the
 * whole screen on a phone, about 40% of a large one.
 */
export function NotificationsDrawer({
  open,
  onClose,
  onNavigate,
  setNotice,
}: NotificationsDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dismissThen = useBackDismiss({ open, onDismiss: onClose });
  // Close first (its Back step is taken), then mark this page and go:
  // Back from there returns here with the drawer open.
  const openLink = (destination: string) =>
    dismissThen(() => {
      markReopenNotificationsOnBack();
      onNavigate(destination);
    });

  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <SlideOverFrame
      label="Notifications"
      onClose={onClose}
      className="sm:max-w-115 lg:max-w-[max(40vw,460px)]"
      // No backdrop-filter: a full-screen blur is redrawn on every scroll step
      // of the list above it (measured: frames twice as long).
      backdropClassName="bg-black/55"
    >
      <NotificationsPanel
        onNavigate={openLink}
        onClose={onClose}
        closeRef={closeRef}
        {...(setNotice ? { setNotice } : {})}
      />
    </SlideOverFrame>
  );
}
