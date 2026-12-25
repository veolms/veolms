import { XIcon as X } from "@phosphor-icons/react/X";
import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { ModalOverlay } from "../components/layers/ModalOverlay";

/** The note fields of the storage dialogs (as the refund request's). */
export const storageFieldClass =
  "mt-1.5 w-full resize-none rounded-xl border border-(--border) bg-(--canvas) px-3 py-2 text-sm text-(--text) outline-none placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";

export const storageLabelClass =
  "block text-[0.82rem] font-semibold text-(--text-secondary)";

/**
 * The frame of the storage dialogs (asking for more space; an admin's
 * approve, limit and block forms), drawn as the app's confirm dialogs are:
 * closes on Escape, Back, the backdrop or the X.
 */
export function StorageDialog({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const titleId = useId();
  if (!open) return null;
  return createPortal(
    <ModalOverlay
      tone="editor"
      onClose={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="relative flex max-h-full w-full max-w-[440px] flex-col rounded-[16px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-(--surface) p-6 shadow-[0_20px_48px_rgba(0,0,0,0.45)] [animation:deleteModalPopIn_0.22s_cubic-bezier(0.16,1,0.3,1)] max-[480px]:p-5">
        <div className="mb-4 flex shrink-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h3
              id={titleId}
              className="m-0 text-[1.1rem] font-bold tracking-tight text-(--text)"
            >
              {title}
            </h3>
            {subtitle ? (
              <p className="m-0 mt-1 text-[0.82rem] text-(--muted)">
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="relative tap-area inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text)"
          >
            <X size={18} />
          </button>
        </div>
        {/* The side room keeps focus rings from being cut off. */}
        <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1">
          {children}
        </div>
        <div className="mt-5 flex shrink-0 flex-wrap justify-end gap-2">
          {footer}
        </div>
      </div>
    </ModalOverlay>,
    document.body,
  );
}
