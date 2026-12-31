import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { getOfflineDataProvider } from "@veolms/web-core";
import { formatTimeAgo } from "../lib/timeAgo";
import { useConnectionState } from "../lib/useOnlineStatus";
import { cn } from "../lib/utils";
import { useAuthStore } from "../store/auth.store";
import { prepareNeedsInternet } from "./NeedsInternet";
import { useNothingKept } from "./nothingKept";

const loadIcons = (): Promise<{
  default: ComponentType<{ isBack: boolean }>;
}> => import("./OfflineLineIcon").catch(() => ({ default: () => null }));
const OfflineLineIcon = lazy(loadIcons);

/** How long "Back online" stays. */
const BACK_ONLINE_MS = 3000;
/** What a page without internet needs is loaded this long after it opened. */
const PREPARE_MS = 5000;

const wordsClasses =
  "flex items-center justify-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))] px-3 py-1.5 text-center text-xs leading-5 font-medium text-(--text)";

/**
 * The app's one line about the connection (lib/connection.ts): there is no
 * internet and the page shows what this device kept, then briefly that it is
 * back. It takes its own room, so it covers nothing.
 *
 * While an answer only takes long it is a small tab over the page instead,
 * taking none: a slow page must not jump each time.
 */
export function OfflineLine({
  kept = true,
  updatedAt,
  className,
}: {
  /** Whether the page is one that is kept on the device. */
  kept?: boolean;
  /** When what the page shows was last given by the server. */
  updatedAt?: number;
  /** The room around the line, taken only while it shows. */
  className?: string;
}) {
  const connection = useConnectionState();
  const nothingKept = useNothingKept();
  // Signed out nothing is kept, and what is on screen is the public site.
  const isSignedIn = useAuthStore((state) => state.isAuthenticated);
  const keepsPages = Boolean(getOfflineDataProvider()?.readPageAnswers);
  const showsKept = kept && keepsPages && isSignedIn && !nothingKept;
  const [wasOffline, setWasOffline] = useState(false);
  if (connection === "offline" && !wasOffline) setWasOffline(true);
  const isBack = connection === "online" && wasOffline;
  useEffect(() => {
    if (!isBack) return undefined;
    const timer = window.setTimeout(() => setWasOffline(false), BACK_ONLINE_MS);
    return () => window.clearTimeout(timer);
  }, [isBack]);

  // Nothing can be loaded once it is needed; but not while the page opens.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadIcons();
      prepareNeedsInternet();
    }, PREPARE_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    // Always there: a screen reader may not announce a live region that
    // appears together with its text.
    <div
      role="status"
      data-offline-line-room=""
      className="pointer-events-none sticky top-(--app-inset-top) z-40 shrink-0"
    >
      {wasOffline ? (
        <p data-offline-line="" className={cn(wordsClasses, className)}>
          <Suspense fallback={null}>
            <OfflineLineIcon isBack={isBack} />
          </Suspense>
          <span>
            {isBack
              ? "Back online"
              : showsKept
                ? "No internet. Showing what is saved on this device."
                : "No internet."}
            {!isBack && showsKept && updatedAt ? (
              <span className="text-(--muted)">
                {" "}
                Updated {formatTimeAgo(updatedAt).toLowerCase()}.
              </span>
            ) : null}
          </span>
        </p>
      ) : connection === "waiting" ? (
        <p className="absolute inset-x-0 top-0 mx-auto w-max max-w-full rounded-b-lg bg-(--text) px-3 py-0.5 text-xs font-semibold text-(--canvas) shadow-md">
          No answer yet, still trying
        </p>
      ) : null}
    </div>
  );
}
