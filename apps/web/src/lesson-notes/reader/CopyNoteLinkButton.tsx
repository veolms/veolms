import { useEffect, useRef, useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { lessonNotesUrl } from "./noteLinks";

const COPIED_FOR_MS = 1800;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies the address of these notes, or of one heading in them, and says
 * "Link copied" for a moment. `variant="heading"` is the small button that
 * shows beside a heading on hover (always on a touch screen).
 */
export function CopyNoteLinkButton({
  headingId,
  headingText,
  variant,
}: {
  headingId?: string;
  headingText?: string;
  variant: "bar" | "heading";
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = async () => {
    if (!(await copyText(lessonNotesUrl(headingId)))) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), COPIED_FOR_MS);
  };

  const label = headingId
    ? `Copy link to “${headingText || "this heading"}”`
    : "Copy link to these notes";
  const Icon = copied ? Check : LinkSimple;

  if (variant === "heading") {
    return (
      <span className="relative ml-1.5 inline-flex align-middle">
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={label}
          title={label}
          data-copied={copied ? "" : undefined}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-(--muted) opacity-0 transition-[opacity,color,background-color] duration-150 group-hover/heading:opacity-100 hover:bg-(--hover) hover:text-(--text) focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-(--accent) data-copied:text-(--note-green) data-copied:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <Icon size={15} weight="bold" aria-hidden="true" />
        </button>
        <span
          role="status"
          className={`pointer-events-none absolute top-1/2 left-full ml-1 -translate-y-1/2 rounded-md bg-(--surface-strong,var(--surface)) px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-(--text) shadow-sm transition-opacity duration-200 ${copied ? "opacity-100" : "opacity-0"}`}
        >
          {copied ? "Link copied" : ""}
        </span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={label}
      title={label}
      className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[0.8125rem]! font-semibold! text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) active:scale-[0.98]"
    >
      <Icon
        size={15}
        weight="bold"
        aria-hidden="true"
        className={copied ? "text-(--accent-ink,var(--accent))" : ""}
      />
      <span role="status" className="hidden sm:inline">
        {copied ? "Link copied" : "Copy link"}
      </span>
    </button>
  );
}
