import {
  DEFAULT_HOME_PAGE_SETTINGS,
  type HomePageSettings,
} from "@veolms/contracts/home-page-defaults";
import type { AcademyBrand } from "../store/academyBrand";

/** The home page's settings before any are saved. */
export function homePageDefaults({
  legacy,
}: Pick<AcademyBrand, "legacy">): HomePageSettings {
  if (!legacy) return DEFAULT_HOME_PAGE_SETTINGS;
  return {
    ...DEFAULT_HOME_PAGE_SETTINGS,
    hero: { ...DEFAULT_HOME_PAGE_SETTINGS.hero, eyebrow: legacy.homeWelcome },
  };
}
