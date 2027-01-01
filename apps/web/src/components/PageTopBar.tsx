import { XIcon as X } from "@phosphor-icons/react/X";
import type { ReactNode } from "react";

/**
 * The slim bar across the top of a page, edge to edge: close on the left,
 * then a small label, the title and what to do on the right. For a class
 * that is on, and for the offer of a link.
 */
export function PageTopBar({
  live,
  onCall = false,
  onClose,
  children,
}: {
  /** It is happening now: tinted red instead of the accent colour. */
  live: boolean;
  /** The person is in it, in another tab: green. */
  onCall?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex h-13 min-w-0 items-center gap-2 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] pr-2 pl-1.5 sm:gap-3 sm:pr-4 sm:pl-3 ${
        onCall
          ? "bg-[color-mix(in_srgb,#059669_14%,var(--surface))]"
          : live
            ? "bg-[color-mix(in_srgb,#e11d48_10%,var(--surface))]"
            : "bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))]"
      }`}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="relative tap-area inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--muted) hover:bg-(--hover) hover:text-(--text)"
      >
        <X size={15} weight="bold" />
      </button>
      {children}
    </div>
  );
}

/** The bar's label with the beating dot: red for live, else the accent. */
export function PulsePill({
  live,
  children,
}: {
  live: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] font-bold tracking-wider whitespace-nowrap uppercase ${
        live ? "bg-rose-600 text-white" : "bg-(--accent) text-(--on-accent)"
      }`}
    >
      <span className="relative inline-flex size-1.5">
        <span className="absolute inset-0 animate-ping rounded-full bg-current opacity-70 motion-reduce:animate-none" />
        <span className="relative size-1.5 rounded-full bg-current" />
      </span>
      {children}
    </span>
  );
}
