import veolmsJson from "../flavours/veolms.json";
import { normaliseSite } from "./sites.ts";

export interface Flavour {
  /** Package name and ID prefix. */
  name: string;
  publisher: string;
  displayName: string;
  description: string;
  /** The one site this build opens, or null for any site. */
  fixedSite: string | null;
  /** Get started's sign-in words, in place of "as on the website". */
  signInHint?: string;
}

/** The build injects the flavour; tests and plain tsc use the VeoLMS file. */
declare const __VEOLMS_FLAVOUR__: Flavour | undefined;

export const FLAVOUR: Flavour =
  typeof __VEOLMS_FLAVOUR__ !== "undefined" ? __VEOLMS_FLAVOUR__ : veolmsJson;

export function id(name: string): string {
  return `${FLAVOUR.name}.${name}`;
}

/** The site a fixed flavour opens; development may point it at a local site. */
export function siteFor(
  flavour: Pick<Flavour, "fixedSite">,
  mode: { development: boolean; devSite?: string },
): string | null {
  return mode.development && mode.devSite && flavour.fixedSite
    ? normaliseSite(mode.devSite)
    : flavour.fixedSite;
}
