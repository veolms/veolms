import type { PublicAcademyBrand } from "@veolms/contracts/platform-settings-defaults";
import { useSyncExternalStore } from "react";
import { builtLegacyBrand } from "#built-legacy-brand";
import type { LegacyBrand } from "../legacy-brand";

/** The academy as its pages show it. */
export interface AcademyBrand extends Omit<PublicAcademyBrand, "legacyBrand"> {
  /** What a site from before keeps showing where nothing is set. */
  legacy: LegacyBrand | null;
}

const present = (
  { legacyBrand: _, ...academy }: PublicAcademyBrand,
  legacy: LegacyBrand | null,
): AcademyBrand => ({
  ...academy,
  supportEmail: academy.supportEmail ?? legacy?.supportEmail ?? null,
  legacy,
});

/**
 * The academy's name and logo. Pages are built with the ones the API had at
 * build time; what the API says now (the public settings) replaces them once
 * the app is running, so a rename needs no rebuild.
 */
const BUILD_BRAND = present(
  (import.meta.env.VEO_ACADEMY_BRAND as PublicAcademyBrand | null) ?? {
    name: "Academy",
    logoUrl: null,
    supportEmail: null,
    companyName: null,
    legacyBrand: false,
  },
  builtLegacyBrand,
);

let brand = BUILD_BRAND;
let answers = 0;
const listeners = new Set<() => void>();

/**
 * `academy` as the public settings carry it: null when the API could not read
 * it (what is shown stays), absent from an API that does not know it yet.
 */
export async function rememberAcademyBrand(
  academy: PublicAcademyBrand | null | undefined,
) {
  if (academy === null) return;
  const answer = ++answers;
  const legacy =
    !academy || academy.legacyBrand
      ? (builtLegacyBrand ?? (await import("../legacy-brand")).legacyBrand)
      : null;
  // A later answer may have come while the legacy branding was loading.
  if (answer !== answers) return;
  const shown = present(
    academy ?? {
      name: legacy?.name ?? brand.name,
      logoUrl: null,
      supportEmail: null,
      companyName: null,
      legacyBrand: true,
    },
    legacy,
  );
  if (JSON.stringify(shown) === JSON.stringify(brand)) return;
  brand = shown;
  for (const listener of listeners) listener();
}

export const academyBrand = () => brand;

/** For text built when it is used: toasts, titles, messages. */
export const academyName = () => brand.name;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * For what is drawn: follows a change, and hydrates with the built page's.
 * Called for the change alone where the words come from a helper that reads
 * `academyName()`, such as `teamBadge()`.
 */
export function useBrand(): AcademyBrand {
  return useSyncExternalStore(
    subscribe,
    () => brand,
    () => BUILD_BRAND,
  );
}
