import { useEffect, useSyncExternalStore } from "react";
import type { LinkOffer } from "@veolms/contracts";

/**
 * The coupon of the last link opened, kept so a course page applies it, also
 * after signing in or coming back another day. The server still prices and
 * checks it; this is only which code to try.
 */

const STORAGE_KEY = "veolms-link-offer-v1";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface KeptLinkOffer {
  linkId: string;
  code: string;
  /** The only courses it is for; null when it is for all of them. */
  courseIds: string[] | null;
  until: number;
}

const listeners = new Set<() => void>();
// The coupon the open course page has applied, so the card can say so.
let appliedCode: string | null = null;
// Who shows a working offer on the open course list: the list itself, above
// its courses, or the floating card (staff managing them). Null: not known yet.
let listDisplay: "list" | "card" | null = null;
// Kept here for this page load when the browser refuses to store it.
let unstoredOffer: KeptLinkOffer | null = null;
let cachedRaw: string | null = null;
let cachedOffer: KeptLinkOffer | null = null;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

const inTime = (offer: KeptLinkOffer | null) =>
  offer && offer.until > Date.now() ? offer : null;

/** The same object for the same stored text, as React's store hook needs. */
function read(): KeptLinkOffer | null {
  if (unstoredOffer) return inTime(unstoredOffer);
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      const stored = raw
        ? (JSON.parse(raw) as Partial<KeptLinkOffer> | null)
        : null;
      cachedOffer =
        stored &&
        typeof stored.linkId === "string" &&
        typeof stored.code === "string" &&
        typeof stored.until === "number" &&
        (stored.courseIds === null || Array.isArray(stored.courseIds))
          ? (stored as KeptLinkOffer)
          : null;
    }
    return inTime(cachedOffer);
  } catch {
    return null;
  }
}

/** With a `code`, only when that is the one kept. */
export function forgetLinkOffer(code?: string): void {
  if (code && read()?.code !== code) return;
  unstoredOffer = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing kept.
  }
  emit();
}

/** Keeps a working coupon; a link whose own coupon is over drops it. */
export function keepLinkOffer({ linkId, coupon }: LinkOffer): void {
  if (coupon?.state !== "active") {
    if (read()?.linkId === linkId) forgetLinkOffer();
    return;
  }
  store({
    linkId,
    code: coupon.code,
    courseIds: coupon.courseIds,
    until: Math.min(Date.now() + MAX_AGE_MS, Date.parse(coupon.expiresAt)),
  });
}

function store(kept: KeptLinkOffer): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
    unstoredOffer = null;
  } catch {
    unstoredOffer = kept;
  }
  emit();
}

/**
 * Follows a change staff made to the link or its coupon since, so a course
 * page applies the coupon whose prices the list shows. It is not kept any
 * longer than before.
 */
export function followLinkOffer({ linkId, coupon }: LinkOffer): void {
  const kept = read();
  if (kept?.linkId !== linkId || coupon?.state !== "active") return;
  const next: KeptLinkOffer = {
    linkId,
    code: coupon.code,
    courseIds: coupon.courseIds,
    until: Math.min(kept.until, Date.parse(coupon.expiresAt)),
  };
  if (JSON.stringify(next) !== JSON.stringify(kept)) store(next);
}

export function useKeptLinkOffer(): KeptLinkOffer | null {
  const kept = useSyncExternalStore(subscribe, read, () => null);
  // An open page lets go of it the moment it is over.
  useEffect(() => {
    if (!kept) return undefined;
    const timer = setTimeout(emit, kept.until - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [kept]);
  return kept;
}

export function setListOfferDisplay(display: "list" | "card" | null): void {
  listDisplay = display;
  emit();
}

export function useListOfferDisplay(): "list" | "card" | null {
  return useSyncExternalStore(
    subscribe,
    () => listDisplay,
    () => null,
  );
}

export function setAppliedLinkCode(code: string | null): void {
  appliedCode = code;
  emit();
}

export function useAppliedLinkCode(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => appliedCode,
    () => null,
  );
}
