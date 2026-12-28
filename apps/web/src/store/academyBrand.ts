import type { PublicAcademyBrand } from "@veolms/contracts/platform-settings-defaults";
import { useSyncExternalStore } from "react";

/**
 * The academy's name and logo. Pages are built with the ones the API had at
 * build time; what the API says now (the public settings) replaces them once
 * the app is running, so a rename needs no rebuild.
 */
const BUILD_BRAND: PublicAcademyBrand = (import.meta.env
  .VEO_ACADEMY_BRAND as PublicAcademyBrand | null) ?? {
  name: "Academy",
  logoUrl: null,
  originalBrand: false,
  supportEmail: null,
};

/** The one address the original academy's pages always showed. */
const ORIGINAL_SUPPORT_EMAIL = "contact@procodrr.com";

let brand = BUILD_BRAND;
const listeners = new Set<() => void>();

export function rememberAcademyBrand(next: PublicAcademyBrand | undefined) {
  if (!next || JSON.stringify(next) === JSON.stringify(brand)) return;
  brand = next;
  for (const listener of listeners) listener();
}

export const academyBrand = () => brand;

/** For text built when it is used: toasts, titles, messages. */
export const academyName = () => brand.name;

export const academySupportEmail = (current: PublicAcademyBrand) =>
  current.supportEmail ??
  (current.originalBrand ? ORIGINAL_SUPPORT_EMAIL : null);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** For what is drawn: follows a change, and hydrates with the built page's. */
export function useBrand(): PublicAcademyBrand {
  return useSyncExternalStore(
    subscribe,
    () => brand,
    () => BUILD_BRAND,
  );
}
