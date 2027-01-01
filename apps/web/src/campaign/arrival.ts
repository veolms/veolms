import {
  VISIT_LINK_PARAM,
  VISIT_MESSAGE_PARAM,
  type RecordVisitRequest,
} from "@veolms/contracts";

/*
 * Whether opening this page is a visit to report
 * (docs/campaign-tracking.md, "From a click to an order").
 */

/** Coming back from these is the same visit going on. */
const RETURN_HOSTS = [
  "accounts.google.com",
  "appleid.apple.com",
  "razorpay.com",
  "cashfree.com",
  "dodopayments.com",
];

/** Set once this tab has reported a visit: a direct one is counted once. */
const TAB_REPORTED_KEY = "veolms-visit-reported";

export interface Arrival {
  body: RecordVisitRequest;
  /** Nothing says where it came from: only reported for someone signed out. */
  direct: boolean;
}

function readReferrerHost(): string | null {
  try {
    return new URL(document.referrer).hostname || null;
  } catch {
    return null;
  }
}

function tabHasReported(): boolean {
  try {
    return window.sessionStorage.getItem(TAB_REPORTED_KEY) === "1";
  } catch {
    // Without storage a direct visit cannot be kept to once per tab.
    return true;
  }
}

export function markTabReported(): void {
  try {
    window.sessionStorage.setItem(TAB_REPORTED_KEY, "1");
  } catch {
    // Nothing to remember it in.
  }
}

/** Null when this page load is not a visit. */
export function readArrival(): Arrival | null {
  // The page a sign-in window comes back to.
  if (/^\/auth\/callback\/?$/.test(window.location.pathname)) return null;

  const params = new URLSearchParams(window.location.search);
  const linkId = params.get(VISIT_LINK_PARAM);
  const message = params.get(VISIT_MESSAGE_PARAM);

  const [navigation] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  const host = readReferrerHost();
  const otherSite =
    host &&
    host !== window.location.hostname &&
    !RETURN_HOSTS.some((own) => host === own || host.endsWith(`.${own}`))
      ? host
      : null;
  const goingOn =
    (host && !otherSite) ||
    navigation?.type === "reload" ||
    navigation?.type === "back_forward";
  // These two are taken out of the address once the server has answered:
  // still there, the visit may not be recorded (a reload on a slow phone).
  // If only the answer was lost, its cookie was too, and the reload counts
  // one new visitor again.
  if (goingOn && !linkId && !message) return null;

  const utm = {
    source: params.get("utm_source"),
    medium: params.get("utm_medium"),
    campaign: params.get("utm_campaign"),
    content: params.get("utm_content"),
    term: params.get("utm_term"),
  };
  const hasUtm = Object.values(utm).some(Boolean);

  const direct = !otherSite && !hasUtm && !linkId && !message;
  if (direct && tabHasReported()) return null;

  return {
    direct,
    body: {
      // Lets the server count retries once. Missing on http and old Safari.
      visitId: crypto.randomUUID?.(),
      path: window.location.pathname.slice(0, 500),
      referrerHost: otherSite,
      utm: hasUtm ? utm : null,
      linkId,
      message,
    },
  };
}
