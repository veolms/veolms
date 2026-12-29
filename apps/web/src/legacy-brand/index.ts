import { LEGACY_BRAND } from "@veolms/contracts/legacy-brand";

import {
  heroPicture,
  type GuestHeroPictures,
} from "../home/guest/guestHeroImage";
import dayLampOnPhone480 from "./home/guest-hero-day-lamp-on-phone-480.webp";
import dayLampOnPhone800 from "./home/guest-hero-day-lamp-on-phone-800.webp";
import dayLampOnPhone1000 from "./home/guest-hero-day-lamp-on-phone-1000.webp";
import dayLampOnWide960 from "./home/guest-hero-day-lamp-on-960.webp";
import dayLampOnWide1440 from "./home/guest-hero-day-lamp-on-1440.webp";
import dayLampOnWide2000 from "./home/guest-hero-day-lamp-on-2000.webp";
import dayPhone480 from "./home/guest-hero-day-phone-480.webp";
import dayPhone800 from "./home/guest-hero-day-phone-800.webp";
import dayPhone1000 from "./home/guest-hero-day-phone-1000.webp";
import dayWide960 from "./home/guest-hero-day-960.webp";
import dayWide1440 from "./home/guest-hero-day-1440.webp";
import dayWide2000 from "./home/guest-hero-day-2000.webp";
import lampOffPhone480 from "./home/guest-hero-lamp-off-phone-480.webp";
import lampOffPhone800 from "./home/guest-hero-lamp-off-phone-800.webp";
import lampOffPhone1000 from "./home/guest-hero-lamp-off-phone-1000.webp";
import lampOffWide960 from "./home/guest-hero-lamp-off-960.webp";
import lampOffWide1440 from "./home/guest-hero-lamp-off-1440.webp";
import lampOffWide2000 from "./home/guest-hero-lamp-off-2000.webp";
import nightPhone480 from "./home/guest-hero-phone-480.webp";
import nightPhone800 from "./home/guest-hero-phone-800.webp";
import nightPhone1000 from "./home/guest-hero-phone-1000.webp";
import nightWide960 from "./home/guest-hero-960.webp";
import nightWide1440 from "./home/guest-hero-1440.webp";
import nightWide2000 from "./home/guest-hero-2000.webp";
import logoSvg from "./procodrr-logo-dark.svg?raw";
import iconUrl from "./procodrr-logo-mark.svg";

const hero: GuestHeroPictures = {
  night: heroPicture(
    [nightPhone480, nightPhone800, nightPhone1000],
    [nightWide960, nightWide1440, nightWide2000],
  ),
  nightLampOff: heroPicture(
    [lampOffPhone480, lampOffPhone800, lampOffPhone1000],
    [lampOffWide960, lampOffWide1440, lampOffWide2000],
  ),
  day: heroPicture(
    [dayPhone480, dayPhone800, dayPhone1000],
    [dayWide960, dayWide1440, dayWide2000],
  ),
  dayLampOn: heroPicture(
    [dayLampOnPhone480, dayLampOnPhone800, dayLampOnPhone1000],
    [dayLampOnWide960, dayLampOnWide1440, dayLampOnWide2000],
  ),
};

/** `LEGACY_BRAND` with its pictures. Loaded only by the sites that show it. */
export const legacyBrand = {
  ...LEGACY_BRAND,
  /** Follows the text colour of where it is drawn. */
  logoSvg: logoSvg.replace(/fill="black"/g, 'fill="currentColor"'),
  iconUrl,
  hero,
};
export type LegacyBrand = typeof legacyBrand;
