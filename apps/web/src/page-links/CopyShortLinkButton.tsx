import { useEffect, useRef, useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";

import { sidePanelIconButtonClasses } from "../components/SidePanel";
import { copyShortLink } from "./copyShortLink";

const variants = {
  /**
   * Beside a page's main button, drawn like the list's filters. It keeps the
   * icon's room and grows over the free space beside it, so nothing moves.
   */
  page: {
    slot: "relative size-10 shrink-0 max-sm:order-last",
    button:
      "absolute top-0 right-0 inline-flex h-10 min-w-10 max-sm:right-auto max-sm:left-0 items-center justify-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--accent)_20%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] text-sm! font-medium! whitespace-nowrap text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)",
    // The narrowest phones have room for the words on two lines only.
    copied:
      "px-3.5 max-[359px]:w-28 max-[359px]:px-2 max-[359px]:text-left max-[359px]:leading-4 max-[359px]:whitespace-normal",
    icon: 17,
  },
  /** In a side panel's header. */
  panel: {
    slot: "contents",
    button: sidePanelIconButtonClasses,
    // Two lines on the narrowest phones, so the header's title stays whole.
    copied:
      "flex! w-auto! items-center gap-1.5 px-2 text-xs! font-semibold! whitespace-nowrap text-(--text)! max-[359px]:w-[4.75rem]! max-[359px]:gap-1 max-[359px]:px-0 max-[359px]:text-left max-[359px]:leading-3.5 max-[359px]:whitespace-normal",
    icon: 16,
  },
} as const;

/** How long the button says it copied. */
const COPIED_MS = 2_000;

export function CopyShortLinkButton({
  path,
  variant,
  wordsClassName = "",
  setNotice,
}: {
  /** The address to link to, read at the press. */
  path: () => string;
  variant: keyof typeof variants;
  /** For the words shown once copied, where a place has no room for them. */
  wordsClassName?: string;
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
    <span className={look.slot}>
      <button
        type="button"
        onClick={() => void copy()}
        // Once it says the words, they are its name.
        aria-label={copied ? undefined : "Copy short link"}
        title={copied ? undefined : "Copy short link"}
        data-control-radius-action
        className={`${look.button} ${copied ? look.copied : ""}`}
      >
        <Icon
          size={look.icon}
          weight={copied ? "bold" : "regular"}
          aria-hidden="true"
          className="shrink-0"
        />
        {copied ? (
          <span className={wordsClassName}>Short link copied</span>
        ) : null}
      </button>
      <span role="status" className="sr-only">
        {copied ? "Short link copied" : ""}
      </span>
    </span>
  );
}
