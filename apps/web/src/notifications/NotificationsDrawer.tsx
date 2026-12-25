import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { SlideOverFrame } from "../components/SlideOverPanel";
import { useBackDismiss } from "../navigation/useBackDismiss";
import type { NavigateTo } from "../routing/navigation";
import { NotificationsPanel } from "./NotificationsPanel";
import { markReopenNotificationsOnBack } from "./reopenOnBack";

export interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  onNavigate: NavigateTo;
  setNotice?: (message: string) => void;
}

/**
 * The bell's notifications, sliding in from the right over the page: the
 * whole screen on a phone, about 40% of a large one and at most 560px.
 */
export function NotificationsDrawer({
  open,
  onClose,
  onNavigate,
  setNotice,
}: NotificationsDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useBackDismiss({ open, onDismiss: onClose });
  // The link takes the drawer's own history step, and the drawer stays up
  // until the new page is in: closing first stepped Back to the page under
  // it, which then showed for a moment (navigation waits for saves to end).
  const { pathname } = useLocation();
  // The page a tapped link left; only then does a new page close the drawer
  // (reopened by Back, it can mount just before the router reaches Home).
  const [leaving, setLeaving] = useState<string | null>(null);
  useEffect(() => {
    if (open && leaving !== null && pathname !== leaving) onClose();
  }, [open, pathname, leaving, onClose]);
  const openLink = (destination: string) => {
    // A link to this same page changes no address: just close.
    if (destination.split(/[?#]/u, 1)[0] === pathname) {
      onNavigate(destination);
      onClose();
      return;
    }
    markReopenNotificationsOnBack();
    setLeaving(pathname);
    onNavigate(destination, { replace: true });
  };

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
      className="sm:max-w-115 lg:max-w-[clamp(460px,40vw,560px)]"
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
