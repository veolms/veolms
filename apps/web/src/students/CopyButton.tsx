import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";

const COPIED_MS = 1800;

/**
 * A press copies the text, and the mark beside it turns into a green check for
 * a moment. It sits above a row's own press.
 */
export function CopyButton({
  text,
  label,
  className = "",
  iconClassName = "",
  iconSize = 14,
  children,
}: {
  text: string;
  /** "Copy email ada@x.com". */
  label: string;
  className?: string;
  /** How the mark shows; a row shows it only under the pointer. */
  iconClassName?: string;
  iconSize?: number;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = (event: MouseEvent) => {
    event.stopPropagation();
    void navigator.clipboard?.writeText(text).then(() => setCopied(true));
  };

  return (
    <button
      type="button"
      onClick={copy}
      // Enter and Space are the button's own, not the row's.
      onKeyDown={(event) => event.stopPropagation()}
      aria-label={label}
      title="Copy"
      className={`relative cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${className}`}
    >
      {children}
      <span
        aria-hidden="true"
        className={`grid shrink-0 place-items-center ${copied ? "text-emerald-500" : `text-(--muted) ${iconClassName}`}`}
      >
        {copied ? (
          <Check size={iconSize + 1} weight="bold" />
        ) : (
          <Copy size={iconSize} />
        )}
      </span>
      <span role="status" className="sr-only">
        {copied ? `${text} copied` : ""}
      </span>
    </button>
  );
}
