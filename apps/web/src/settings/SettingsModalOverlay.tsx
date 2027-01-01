import { createPortal } from "react-dom";
import type { ReactNode } from "react";
// Settings can be opened directly, so their modal styles belong to this shared overlay.
import "../auth/mfa-setup.css";
import { ModalOverlay } from "../components/layers/ModalOverlay";

export function SettingsModalOverlay({
  labelledBy,
  onClose,
  children,
}: {
  labelledBy: string;
  /** Escape, Back and a press on the tint close it. Leave out for a pop-up
      that must not be lost by accident. */
  onClose?: () => void;
  children: ReactNode;
}) {
  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <ModalOverlay
      onClose={onClose}
      className="auth-mfa-setup__overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      {children}
    </ModalOverlay>,
    document.body,
  );
}
