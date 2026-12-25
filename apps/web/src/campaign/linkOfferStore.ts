import { useSyncExternalStore } from "react";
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

/** The same object for the same stored text, as React's store hook needs. */
function read(): KeptLinkOffer | null {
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
    return cachedOffer && cachedOffer.until > Date.now() ? cachedOffer : null;
  } catch {
    return null;
  }
}

/** With a `code`, only when that is the one kept. */
export function forgetLinkOffer(code?: string): void {
  if (code && read()?.code !== code) return;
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
  const kept: KeptLinkOffer = {
    linkId,
    code: coupon.code,
    courseIds: coupon.courseIds,
    until: Math.min(Date.now() + MAX_AGE_MS, Date.parse(coupon.expiresAt)),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // Without storage the card still names the code.
  }
  emit();
}

export function useKeptLinkOffer(): KeptLinkOffer | null {
  return useSyncExternalStore(subscribe, read, () => null);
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
