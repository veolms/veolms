import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import { UserIcon } from "@phosphor-icons/react/User";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { useEffect, useState } from "react";

import type { AvatarImageVariant } from "@veolms/contracts";

import { ResponsiveAvatar } from "../components/ResponsiveAvatar";
import { cn } from "../lib/utils";
import { chatService } from "../services/chat";
import { initials } from "./chatFormat";

const SIZES = {
  xs: "size-5 text-[0.5rem]",
  sm: "size-8 text-[0.7rem]",
  md: "size-10 text-[0.82rem]",
  lg: "size-12 text-[0.95rem]",
  xl: "size-24 text-[1.9rem]",
} as const;
/** The pixel size of each, so the smallest fitting copy is fetched. */
const PIXELS = { xs: 20, sm: 32, md: 40, lg: 48, xl: 96 } as const;

/** Soft colours for initials, picked from the name so each person keeps one. */
const TONES = [
  "#e5484d",
  "#e93d82",
  "#8e4ec6",
  "#6e56cf",
  "#3e63dd",
  "#0090ff",
  "#00a2c7",
  "#12a594",
  "#30a46c",
  "#f76b15",
  "#ad7f58",
  "#8d8d86",
] as const;

/**
 * Pictures that lately failed to load. Drawn again (another list, another
 * page), such a one goes straight to its mark instead of a blank circle.
 * A connection that comes back forgets them all: most failed for want of it.
 */
const broken = new Set<string>();
const BROKEN_MS = 5 * 60_000;

function rememberBroken(url: string) {
  broken.add(url);
  setTimeout(() => broken.delete(url), BROKEN_MS);
}

/** Those on screen showing a mark for a failed picture. */
const waiting = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    broken.clear();
    for (const tryAgain of waiting) tryAgain();
  });
}

function toneFor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length]!;
}

/**
 * A person's picture (their photo, or the avatar made for them at sign-up);
 * when there is none or it fails to load, two initials on a colour of their
 * own, as in WhatsApp. Groups get a group mark.
 */
export function ChatAvatar({
  name,
  url,
  srcSet,
  group = false,
  assistant = false,
  unnamed = false,
  size = "lg",
  className,
}: {
  name: string;
  url?: string | null;
  /** The account's own sizes (Settings), when known. */
  srcSet?: readonly AvatarImageVariant[] | null;
  group?: boolean;
  /** The chat assistant: a sparkle mark instead of initials. */
  assistant?: boolean;
  /** Only a number is known: a person's mark instead of initials. */
  unnamed?: boolean;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(() =>
    url && broken.has(url) ? url : null,
  );
  // A group picture's CDN link that stopped working: read through the API.
  const [fallback, setFallback] = useState<{ from: string; to: string }>();
  const shown = url && fallback?.from === url ? fallback.to : url;
  useEffect(() => {
    if (failed === null) return;
    const tryAgain = () => setFailed(null);
    waiting.add(tryAgain);
    return () => void waiting.delete(tryAgain);
  }, [failed]);
  const base = cn(
    "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold select-none",
    SIZES[size],
    className,
  );
  if (shown && failed !== shown) {
    return (
      <span className={cn(base, "bg-(--chat-input)")}>
        {/* The site's avatar loader: small CDN copies first, and the
            original files when a copy is missing (Google photos). */}
        <ResponsiveAvatar
          src={shown}
          srcSet={srcSet ?? null}
          sizes={`${PIXELS[size]}px`}
          width={PIXELS[size]}
          height={PIXELS[size]}
          alt=""
          onError={() => {
            const to = chatService.fileFallbackUrl(shown);
            if (to && url) setFallback({ from: url, to });
            else {
              setFailed(shown);
              if (url) rememberBroken(url);
            }
          }}
          className="size-full object-cover"
        />
      </span>
    );
  }
  if (assistant) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          base,
          "bg-[color-mix(in_srgb,var(--accent)_22%,var(--surface-strong))] text-(--accent-ink)",
        )}
      >
        <Sparkle weight="fill" className="size-[55%]" />
      </span>
    );
  }
  if (group) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          base,
          "bg-[color-mix(in_srgb,var(--accent)_22%,var(--surface-strong))] text-(--accent-ink)",
        )}
      >
        <UsersThree weight="fill" className="size-[55%]" />
      </span>
    );
  }
  const tone = toneFor(name);
  return (
    <span
      aria-hidden="true"
      className={base}
      style={{
        background: `color-mix(in srgb, ${tone} 26%, var(--surface-strong))`,
        color: `color-mix(in srgb, ${tone} 70%, var(--text))`,
      }}
    >
      {unnamed ? (
        <UserIcon weight="fill" className="size-[55%]" />
      ) : (
        initials(name)
      )}
    </span>
  );
}
