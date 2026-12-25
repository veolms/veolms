import { useEffect, useRef, useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";

import { sidePanelIconButtonClasses } from "../components/SidePanel";
import { copyShortLink } from "./copyShortLink";

const variants = {
  /** Beside a page's main button, drawn like the list's filters. */
  page: {
    button:
      "inline-flex h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--accent)_20%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] text-sm font-semibold whitespace-nowrap text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)",
    copied: "px-3.5",
    icon: 17,
  },
  /** In a side panel's header. */
  panel: {
    button: sidePanelIconButtonClasses,
    copied:
      "flex! w-auto! items-center gap-1.5 px-2 text-xs font-semibold whitespace-nowrap text-(--text)!",
    icon: 16,
  },
} as const;

/** How long the button says it copied. */
const COPIED_MS = 2_000;

export function CopyShortLinkButton({
  path,
  variant,
  className = "",
  setNotice,
}: {
  /** The address to link to, read at the press. */
  path: () => string;
  variant: keyof typeof variants;
  className?: string;
  setNotice?: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const busy = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    if (busy.current) return;
    busy.current = true;
    window.clearTimeout(timer.current);
    setCopied(false);
    const outcome = await copyShortLink(path());
    busy.current = false;
    if (outcome === "copied") {
      setCopied(true);
      timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
    } else
      setNotice?.(
        outcome === "not-made"
          ? "Couldn't make the short link. Please try again."
          : "Couldn't copy the short link. Please try again.",
      );
  };

  const look = variants[variant];
  const Icon = copied ? Check : LinkSimple;
  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        // Once it says the words, they are its name.
        aria-label={copied ? undefined : "Copy short link"}
        title={copied ? undefined : "Copy short link"}
        data-control-radius-action
        className={`${look.button} ${copied ? look.copied : ""} ${className}`}
      >
        <Icon
          size={look.icon}
          weight={copied ? "bold" : "regular"}
          aria-hidden="true"
        />
        {copied ? "Short link copied" : null}
      </button>
      <span role="status" className="sr-only">
        {copied ? "Short link copied" : ""}
      </span>
    </>
  );
}
