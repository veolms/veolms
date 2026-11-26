import type { SiteNotice } from "@veolms/contracts";
import { useState } from "react";
import { useLocation } from "react-router";

import { useCurrentUser } from "../services/auth";
import { useSiteNotices } from "../services/site-notices";
import { getUserRoles, isStaffRole } from "../shell/workspaceRole";

/**
 * The site's notices (see `setSiteNoticesProvider` on the server): public
 * ones on every page, admin ones for staff too. They float in the corner,
 * so no page moves when one appears or ends. Info notices can be hidden;
 * the hidden ones are remembered on this device. A self-hosted install has
 * none, and this renders nothing.
 */

const HIDDEN_KEY = "veolms-hidden-site-notices";

function readHidden(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(HIDDEN_KEY) ?? "[]",
    );
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

const SEVERITY_CLASSES: Record<SiteNotice["severity"], string> = {
  info: "border-l-(--accent)",
  warning: "border-l-amber-500",
  maintenance: "border-l-rose-500",
};

const SEVERITY_LABELS: Record<SiteNotice["severity"], string> = {
  info: "Notice",
  warning: "Important",
  maintenance: "Maintenance",
};

export function SiteNotices() {
  const { pathname } = useLocation();
  const user = useCurrentUser();
  const staff = isStaffRole(getUserRoles(user.data));
  const publicNotices = useSiteNotices("public");
  const adminNotices = useSiteNotices("admin", staff);
  const [hidden, setHidden] = useState<string[]>(readHidden);

  // The video player and lessons get the whole screen.
  if (pathname.startsWith("/learn/")) return null;

  const notices = [
    ...(publicNotices.data?.items ?? []),
    ...(staff ? (adminNotices.data?.items ?? []) : []),
  ].filter(
    (notice, index, all) =>
      !hidden.includes(notice.id) &&
      all.findIndex((other) => other.id === notice.id) === index,
  );
  if (notices.length === 0) return null;

  const hide = (id: string) => {
    const next = [...hidden, id].slice(-50);
    setHidden(next);
    try {
      window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {
      // Private browsing: hidden for this visit only.
    }
  };

  return (
    <aside
      aria-label="Site notices"
      className="pointer-events-none fixed right-4 bottom-4 z-60 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 max-[640px]:bottom-20"
    >
      {notices.slice(0, 3).map((notice) => (
        <div
          key={notice.id}
          role={notice.severity === "info" ? "status" : "alert"}
          className={`pointer-events-auto rounded-xl border border-l-4 border-(--border) bg-(--surface) px-4 py-3 text-(--text) shadow-[0_12px_32px_rgba(0,0,0,0.18)] ${SEVERITY_CLASSES[notice.severity]}`}
        >
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="m-0 text-[11px] font-bold tracking-wider text-(--muted) uppercase">
                {SEVERITY_LABELS[notice.severity]}
              </p>
              <p className="m-0 mt-0.5 text-sm leading-5 font-semibold">
                {notice.title}
              </p>
              {notice.body ? (
                <p className="m-0 mt-1 text-[13px] leading-[19px] text-(--text-secondary)">
                  {notice.body}
                </p>
              ) : null}
            </div>
            {notice.dismissible ? (
              <button
                type="button"
                onClick={() => hide(notice.id)}
                aria-label={`Hide “${notice.title}”`}
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text)"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  aria-hidden="true"
                >
                  <path
                    d="M3 3l8 8M11 3l-8 8"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            ) : null}
          </div>
        </div>
      ))}
    </aside>
  );
}
