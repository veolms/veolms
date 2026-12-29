import { legacyBrand, type LegacyBrand } from "./index";

/**
 * vite.config.ts points `#built-legacy-brand` here for a site that shows the
 * legacy branding, so its pages are built with it and nothing flashes. Every
 * other site gets `./none` and none of it in its bundle.
 */
export const builtLegacyBrand: LegacyBrand | null = legacyBrand;
