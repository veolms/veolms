import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopySimpleIcon as CopySimple } from "@phosphor-icons/react/CopySimple";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { copyTextToClipboard } from "../lib/clipboard";
import { cn } from "../lib/utils";

interface UserIdBadgeProps {
  userId?: string | null;
  className?: string;
  /** Optional prefix label (defaults to "User ID"). */
  label?: string;
  onCopied?: (message: string) => void;
}

/** Compact copyable pill displaying a member's canonical user ID. */
export function UserIdBadge({
  userId,
  className,
  label = "User ID",
  onCopied,
}: UserIdBadgeProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, [userId]);

  if (!userId) return null;

  const handleCopy = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    void copyTextToClipboard(userId).then((ok) => {
      if (!ok) {
        onCopied?.("Couldn't copy User ID.");
        return;
      }
      setCopied(true);
      onCopied?.(`User ID ${userId} copied.`);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1800);
    });
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={`Copy user ID ${userId}`}
      title={copied ? "Copied!" : `User ID: ${userId} (click to copy)`}
      data-user-id={userId}
      className={cn(
        "inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-(--surface-strong) px-2 py-0.5 font-mono text-[10.5px] leading-tight text-(--muted) transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)",
        className,
      )}
    >
      <span className="shrink-0 font-sans text-[10px] font-semibold tracking-wide text-(--muted) uppercase">
        {label}
      </span>
      <span className="min-w-0 truncate select-all">{userId}</span>
      {copied ? (
        <Check
          size={12}
          weight="bold"
          className="shrink-0 text-emerald-500"
          aria-hidden="true"
        />
      ) : (
        <CopySimple
          size={12}
          className="shrink-0 opacity-75"
          aria-hidden="true"
        />
      )}
    </button>
  );
}
