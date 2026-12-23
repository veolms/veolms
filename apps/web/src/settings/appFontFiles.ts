import interUrl from "../assets/fonts/inter-latin.woff2?url";
import poppins400Url from "../assets/fonts/poppins-latin-400.woff2?url";
import poppins500Url from "../assets/fonts/poppins-latin-500.woff2?url";
import poppins600Url from "../assets/fonts/poppins-latin-600.woff2?url";
import poppins700Url from "../assets/fonts/poppins-latin-700.woff2?url";
// Atkinson (see styles.css):
// import atkinsonUrl from "../assets/fonts/atkinson-latin.woff2?url";
import type { AppFontFiles } from "./appFont";

export const APP_FONT_FILES: AppFontFiles = {
  system: [],
  inter: [interUrl],
  poppins: [poppins400Url, poppins500Url, poppins600Url, poppins700Url],
  // atkinson: [atkinsonUrl],
};
