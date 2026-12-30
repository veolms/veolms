import { WifiHighIcon as WifiHigh } from "@phosphor-icons/react/WifiHigh";
import { WifiSlashIcon as WifiSlash } from "@phosphor-icons/react/WifiSlash";
import { useEffect, useState } from "react";

import { useConnectionState } from "../lib/useOnlineStatus";

const BACK_ONLINE_MS = 3_000;

/**
 * The small tab at the top edge that says there is no internet, for as long
 * as there is none, and for a moment that it is back. At the top: the
 * bottom has the phone's menu, the comment boxes and the messages. Nothing
 * under it moves, and presses go through it.
 */
export function ConnectionBar() {
  const connection = useConnectionState();
  const [wasOffline, setWasOffline] = useState(false);
  if (connection === "offline" && !wasOffline) setWasOffline(true);
  const isBack = connection === "online" && wasOffline;

  useEffect(() => {
    if (!isBack) return undefined;
    const timer = window.setTimeout(() => setWasOffline(false), BACK_ONLINE_MS);
    return () => window.clearTimeout(timer);
  }, [isBack]);

  const text = isBack
    ? "Back online"
    : connection === "offline" || wasOffline
      ? "You're offline"
      : connection === "waiting"
        ? "No answer yet, still trying"
        : null;
  const Icon = isBack ? WifiHigh : WifiSlash;

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-0 z-1600 flex justify-center"
    >
      {text ? (
        <p
          className={`flex items-center gap-1.5 rounded-b-lg px-3 pt-[calc(2px+var(--app-inset-top,0px))] pb-[3px] text-xs font-semibold shadow-md ${isBack ? "bg-emerald-700 text-white" : "bg-(--text) text-(--canvas)"}`}
        >
          <Icon size={14} weight="bold" aria-hidden="true" />
          {text}
        </p>
      ) : null}
    </div>
  );
}
