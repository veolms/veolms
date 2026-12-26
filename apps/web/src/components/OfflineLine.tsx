import { CloudCheck } from "@phosphor-icons/react/CloudCheck";
import { CloudSlash } from "@phosphor-icons/react/CloudSlash";
import { useEffect, useState } from "react";
import { useIsOffline } from "../lib/reachability";
import { formatTimeAgo } from "../lib/timeAgo";
import { cn } from "../lib/utils";

/** How long "Back online" stays. */
const BACK_ONLINE_MS = 3000;

/**
 * One slim line saying there is no internet and the page shows what this
 * device kept, then briefly that it is back. Nothing while online.
 */
export function OfflineLine({
  updatedAt,
  className,
}: {
  /** When what the page shows was last given by the server. */
  updatedAt?: number;
  className?: string;
}) {
  const offline = useIsOffline();
  const [was, setWas] = useState(offline);
  const [back, setBack] = useState(false);
  if (was !== offline) {
    setWas(offline);
    setBack(!offline);
  }
  useEffect(() => {
    if (!back) return undefined;
    const timer = window.setTimeout(() => setBack(false), BACK_ONLINE_MS);
    return () => window.clearTimeout(timer);
  }, [back]);

  if (!offline && !back) return null;
  const Icon = offline ? CloudSlash : CloudCheck;
  return (
    <p
      role="status"
      data-offline-line=""
      className={cn(
        "flex shrink-0 items-center justify-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))] px-3 py-1.5 text-center text-xs leading-5 font-medium text-(--text)",
        className,
      )}
    >
      <Icon
        size={16}
        weight="bold"
        className="shrink-0 text-(--muted)"
        aria-hidden="true"
      />
      <span>
        {offline
          ? "No internet. Showing what is saved on this device."
          : "Back online"}
        {offline && updatedAt ? (
          <span className="text-(--muted)">
            {" "}
            Updated {formatTimeAgo(updatedAt).toLowerCase()}.
          </span>
        ) : null}
      </span>
    </p>
  );
}
