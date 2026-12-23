// The app's typeface, chosen in Settings > Appearance and kept on this device.
// No imports: appFont.test.ts runs this file in plain Node.

export const APP_FONT_STORAGE_KEY = "veolms-app-font";

// `face` is the @font-face family in styles.css to fetch before switching.
export const APP_FONTS = [
  {
    id: "default",
    name: "Manrope",
    note: "The app's own font",
    family: "var(--app-font-default)",
    face: null,
  },
  {
    id: "system",
    name: "System",
    note: "The font of your phone or computer",
    family: "system-ui, sans-serif",
    face: null,
  },
  {
    id: "inter",
    name: "Inter",
    note: "Plain and compact",
    family: '"App Inter"',
    face: "App Inter",
  },
  {
    id: "poppins",
    name: "Poppins",
    note: "Round and friendly",
    family: '"App Poppins"',
    face: "App Poppins",
  },
  {
    id: "atkinson",
    name: "Atkinson Hyperlegible Next",
    note: "Letters that are hard to mix up",
    family: '"App Atkinson"',
    face: "App Atkinson",
  },
] as const;

export type AppFontId = (typeof APP_FONTS)[number]["id"];

/** The choices besides the default, each with the font files it needs. A font
    without an entry is not offered, and a saved one counts as the default. */
export type AppFontFiles = Partial<Record<AppFontId, readonly string[]>>;

export const getAppFontChoices = (files: AppFontFiles) =>
  APP_FONTS.filter(({ id }) => id === "default" || Object.hasOwn(files, id));

export function readAppFont(files: AppFontFiles): AppFontId {
  try {
    const saved = window.localStorage.getItem(APP_FONT_STORAGE_KEY);
    return (
      getAppFontChoices(files).find(({ id }) => id === saved)?.id ?? "default"
    );
  } catch {
    return "default";
  }
}

export function applyAppFont(id: AppFontId) {
  const root = document.documentElement;
  if (id === "default") delete root.dataset.appFont;
  else root.dataset.appFont = id;
  try {
    if (id === "default") {
      window.localStorage.removeItem(APP_FONT_STORAGE_KEY);
    } else window.localStorage.setItem(APP_FONT_STORAGE_KEY, id);
  } catch {
    // Storage is blocked: the choice lasts for this visit.
  }
}

/** Fetches the font's files, so the old font stays up until they are in. */
export async function loadAppFont(id: AppFontId) {
  const face = APP_FONTS.find((font) => font.id === id)?.face;
  if (!face) return;
  await Promise.all(
    [400, 500, 600, 700].map((weight) =>
      document.fonts.load(`${weight} 1em "${face}"`),
    ),
  );
}

/** For the page head: sets the saved font before the first paint and asks for
    its files. `dataset.appFont` is written out so the critical CSS step keeps
    the rules for it (scripts/inline-critical-css.mjs). */
export const getAppFontBootstrapScript = (files: AppFontFiles) =>
  `(function(){try{var files=${JSON.stringify(files)};var id=window.localStorage.getItem(${JSON.stringify(APP_FONT_STORAGE_KEY)});if(!Object.prototype.hasOwnProperty.call(files,id))return;var root=document.documentElement;root.dataset.appFont=id;files[id].forEach(function(href){var link=document.createElement("link");link.rel="preload";link.as="font";link.type="font/woff2";link.crossOrigin="anonymous";link.href=href;document.head.appendChild(link)})}catch(error){}})();`;
