import { useEffect, type RefObject } from "react";
import {
  DASHBOARD_SNAPSHOT_SESSION_KEY_PREFIX,
  DASHBOARD_SUMMARY_SESSION_KEY_PREFIX,
  DEVICE_COPY_KEY_PREFIX,
} from "../../store/accountBrowserState";
import { authStore } from "../../store/auth.store";
import { AUTH_IDENTITY_HINT_KEY } from "../../store/sessionPresence";

/**
 * The dashboard, shown as it was last drawn until it can be shown for real.
 *
 * The dashboard waits for the app to start, the session check, its
 * permission, its code and its numbers, one after another: placeholders for
 * 1.8 s on a phone that had every file, and for 10 s where some were still
 * on their way (vivo V2055, 1 Dec 2026). So, as the learner's home does (see
 * `home/learner/learnerHomeSnapshot.ts`), it keeps itself when it is left:
 *
 * - a script in the document's head puts it in the page before the first
 *   paint, in place of the placeholders;
 * - from hydration until the dashboard is ready the shell shows the same
 *   thing (`KeptDashboard`).
 *
 * It cannot be used (`inert`): its buttons belong to nothing. What it says
 * is replaced by the dashboard's own answer a moment later.
 *
 * Kept on the device with the account's other copies
 * (`store/accountDeviceCopy.ts`) and gone with the session. The academy's
 * numbers are kept; the two lists of other people's doings (new learners,
 * discussions) are not: their panels are kept empty.
 *
 * Only the build that drew it shows it: it names that build's stylesheet,
 * which otherwise arrives with the dashboard's code.
 */
export const DASHBOARD_RESTORED_ATTRIBUTE = "data-dashboard-restored";

const MAX_SNAPSHOT_LENGTH = 600_000;
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

export interface DashboardSnapshot {
  userId: string;
  build: string;
  html: string;
  /** The dashboard's own stylesheets, by address. */
  styles: string[];
  width: number;
  savedAt: number;
}

/** The lists whose contents are other people's. */
const PRIVATE_LISTS = "[data-dashboard-private]";

function saveDashboardSnapshot(
  dashboard: HTMLElement,
  userId: string,
  build: string,
) {
  // Still filling in: the last one kept is closer.
  if (dashboard.querySelector('[aria-busy="true"]')) return;
  const copy = dashboard.cloneNode(true) as HTMLElement;
  copy
    .querySelectorAll('script, [role="menu"], [role="dialog"], form')
    .forEach((element) => element.remove());
  const shown = dashboard.querySelectorAll<HTMLElement>(PRIVATE_LISTS);
  copy.querySelectorAll<HTMLElement>(PRIVATE_LISTS).forEach((list, index) => {
    const height = shown[index]?.getBoundingClientRect().height ?? 0;
    list.replaceChildren();
    if (height > 0) list.style.height = `${Math.round(height)}px`;
  });
  const html = copy.outerHTML;
  if (html.length > MAX_SNAPSHOT_LENGTH) return;
  const styles = [
    ...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ]
    // A chunk's stylesheet is linked by its whole address.
    .map((link) => new URL(link.href).pathname)
    .filter((href) => /^\/assets\/[^/]*dashboard[^/]*\.css$/iu.test(href));
  if (styles.length === 0) return;
  try {
    sessionStorage.setItem(
      DASHBOARD_SNAPSHOT_SESSION_KEY_PREFIX + userId,
      JSON.stringify({
        userId,
        build,
        html,
        styles,
        width: window.innerWidth,
        savedAt: Date.now(),
      } satisfies DashboardSnapshot),
    );
  } catch {
    // Not kept: the next opening shows the placeholders.
  }
}

/**
 * Keeps the dashboard once everything on it is in (`ready`): soon after, so
 * that leaving it for another page does not lose it, and whenever the tab is
 * left or hidden.
 */
export function useDashboardSnapshot(
  dashboardRef: RefObject<HTMLElement | null>,
  userId: string | null,
  build: string,
  ready: boolean,
) {
  useEffect(() => {
    if (!userId || !ready) return undefined;
    const save = () => {
      if (dashboardRef.current) {
        saveDashboardSnapshot(dashboardRef.current, userId, build);
      }
    };
    const saveWhenHidden = () => {
      if (document.visibilityState === "hidden") save();
    };
    const timer = window.setTimeout(save, 2500);
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", saveWhenHidden);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", saveWhenHidden);
    };
  }, [build, dashboardRef, ready, userId]);
}

/** The dashboard as this account last left it, or null. Never while hydrating. */
export function readDashboardSnapshot(build: string): DashboardSnapshot | null {
  try {
    const userId =
      authStore.getState().user?.id ?? authStore.getIdentityHint()?.userId;
    if (!userId) return null;
    const saved = JSON.parse(
      sessionStorage.getItem(DASHBOARD_SNAPSHOT_SESSION_KEY_PREFIX + userId) ||
        "null",
    ) as DashboardSnapshot | null;
    return saved &&
      saved.userId === userId &&
      saved.build === build &&
      typeof saved.html === "string" &&
      Array.isArray(saved.styles) &&
      saved.width === window.innerWidth &&
      Date.now() - saved.savedAt < KEPT_MS
      ? saved
      : null;
  } catch {
    return null;
  }
}

/**
 * Forgotten, its numbers too, when the account's home turns out to be
 * another: here and on the device.
 */
export function forgetKeptDashboard(userId: string) {
  for (const prefix of [
    DASHBOARD_SNAPSHOT_SESSION_KEY_PREFIX,
    DASHBOARD_SUMMARY_SESSION_KEY_PREFIX,
  ]) {
    try {
      sessionStorage.removeItem(prefix + userId);
      localStorage.removeItem(DEVICE_COPY_KEY_PREFIX + prefix + userId);
    } catch {
      // Nothing kept.
    }
  }
}

function restoreDashboard(config: {
  identityKey: string;
  prefix: string;
  restored: string;
  build: string;
  keptMs: number;
}) {
  try {
    const root = document.documentElement;
    const path = location.pathname.replace(/\/+$/, "");
    if (path !== "" && path !== "/home") return;
    if (root.getAttribute("data-session-hint") !== "signed-in") return;
    const home = root.getAttribute("data-home-hint");
    if (home !== "dashboard" && home !== "admin-dashboard") return;
    const hint = JSON.parse(
      sessionStorage.getItem(config.identityKey) || "null",
    );
    if (!hint || typeof hint.userId !== "string") return;
    const saved = JSON.parse(
      sessionStorage.getItem(config.prefix + hint.userId) || "null",
    );
    if (
      !saved ||
      saved.userId !== hint.userId ||
      saved.build !== config.build ||
      typeof saved.html !== "string" ||
      saved.width !== innerWidth ||
      !(Date.now() - saved.savedAt < config.keptMs)
    ) {
      return;
    }
    const style = document.createElement("style");
    style.textContent =
      ":root[" +
      config.restored +
      "] [data-dashboard-shell]{display:none!important}" +
      "[data-dashboard-snapshot] *{animation:none!important;transition:none!important}";
    document.head.appendChild(style);
    saved.styles.forEach((href: string) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      document.head.appendChild(link);
    });
    const put = () => {
      const slot = document.querySelector("[data-dashboard-snapshot]");
      if (!slot) return false;
      slot.innerHTML = saved.html;
      const words = slot.querySelector(
        ".creator-dashboard-greeting > span",
      )?.firstChild;
      if (words && words.nodeType === 3) {
        const hour = new Date().getHours();
        (words as Text).data = (words as Text).data.replace(
          /^Good (morning|afternoon|evening|night)/,
          // The same words as dashboardFormat.ts.
          hour >= 5 && hour < 12
            ? "Good morning"
            : hour >= 12 && hour < 17
              ? "Good afternoon"
              : hour >= 17 && hour < 21
                ? "Good evening"
                : "Good night",
        );
      }
      root.setAttribute(config.restored, "");
      return true;
    };
    if (put()) return;
    const observer = new MutationObserver(() => {
      if (put()) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", () => {
      observer.disconnect();
      put();
    });
  } catch {
    // The placeholders stay, as before.
  }
}

/** Runs from the document's head (see root.tsx). */
export const getDashboardSnapshotBootstrapScript = (build: string) =>
  `(${restoreDashboard.toString()})(${JSON.stringify({
    identityKey: AUTH_IDENTITY_HINT_KEY,
    prefix: DASHBOARD_SNAPSHOT_SESSION_KEY_PREFIX,
    restored: DASHBOARD_RESTORED_ATTRIBUTE,
    build,
    keptMs: KEPT_MS,
  })});`;
