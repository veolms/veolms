import { SITE_THEMES, type SiteFontId, type SiteLook } from "@veolms/contracts";

/**
 * The fonts a site can choose (PRD D-6). Free (SIL Open Font Licence) and
 * served from our own address out of the Fontsource packages, so a page
 * downloads only the one or two it uses, from no other company.
 */
export interface SiteFont {
  id: SiteFontId;
  label: string;
  category: "sans" | "serif";
  /** The CSS font-family value, with fallbacks while it loads. */
  stack: string;
  /** The npm package its files come from. */
  pkg: string;
  /** Its files (Latin), with the weights each covers. */
  faces: ReadonlyArray<{ file: string; weight: string; italic?: boolean }>;
}

const SANS = "ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";

function variable(
  id: SiteFontId,
  label: string,
  family: string,
  category: "sans" | "serif",
): SiteFont {
  return {
    id,
    label,
    category,
    stack: `'${family}',${category === "serif" ? SERIF : SANS}`,
    pkg: `@fontsource-variable/${id}`,
    faces: [
      { file: `${id}-latin-wght-normal.woff2`, weight: "100 900" },
      // Serif headlines set a starred word in italic (theme "Paper").
      ...(category === "serif"
        ? [
            {
              file: `${id}-latin-wght-italic.woff2`,
              weight: "100 900",
              italic: true,
            },
          ]
        : []),
    ],
  };
}

export const SITE_FONTS: readonly SiteFont[] = [
  variable("inter", "Inter", "Inter Variable", "sans"),
  {
    id: "poppins",
    label: "Poppins",
    category: "sans",
    stack: `'Poppins',${SANS}`,
    pkg: "@fontsource/poppins",
    faces: ["400", "500", "600", "700", "800"].map((weight) => ({
      file: `poppins-latin-${weight}-normal.woff2`,
      weight,
    })),
  },
  variable(
    "plus-jakarta-sans",
    "Plus Jakarta Sans",
    "Plus Jakarta Sans Variable",
    "sans",
  ),
  variable("dm-sans", "DM Sans", "DM Sans Variable", "sans"),
  variable("manrope", "Manrope", "Manrope Variable", "sans"),
  variable("outfit", "Outfit", "Outfit Variable", "sans"),
  variable("montserrat", "Montserrat", "Montserrat Variable", "sans"),
  variable("nunito", "Nunito", "Nunito Variable", "sans"),
  variable("space-grotesk", "Space Grotesk", "Space Grotesk Variable", "sans"),
  variable(
    "playfair-display",
    "Playfair Display",
    "Playfair Display Variable",
    "serif",
  ),
  variable("lora", "Lora", "Lora Variable", "serif"),
  variable("fraunces", "Fraunces", "Fraunces Variable", "serif"),
];

export function siteFont(id: SiteFontId | undefined): SiteFont | undefined {
  return id ? SITE_FONTS.find((font) => font.id === id) : undefined;
}

/** The package a served font file comes from, or null for any other name. */
export function fontFilePackage(file: string): string | null {
  for (const font of SITE_FONTS) {
    if (font.faces.some((face) => face.file === file)) return font.pkg;
  }
  return null;
}

/** The family name used in @font-face, from the stack's first entry. */
function familyOf(font: SiteFont): string {
  return font.stack.slice(1, font.stack.indexOf("'", 1));
}

/** @font-face rules for these fonts, their files at `url(file)`. */
export function fontFaceCss(
  fonts: ReadonlyArray<SiteFont>,
  url: (file: string) => string,
): string {
  return fonts
    .flatMap((font) =>
      font.faces.map(
        (face) =>
          `@font-face{font-family:'${familyOf(font)}';src:url('${url(face.file)}') format('woff2');font-weight:${face.weight};font-style:${face.italic ? "italic" : "normal"};font-display:swap}`,
      ),
    )
    .join("\n");
}

/**
 * The fonts a site uses, heading first, each once: the brand's own choice,
 * else its theme's.
 */
export function brandFonts(
  look: Pick<SiteLook, "themeId" | "brand">,
): SiteFont[] {
  const theme = SITE_THEMES[look.themeId].fontIds;
  const fonts = [
    siteFont(look.brand?.headingFont ?? theme?.heading),
    siteFont(look.brand?.bodyFont ?? theme?.body),
  ];
  return fonts.filter(
    (font, index): font is SiteFont =>
      Boolean(font) &&
      fonts.findIndex((other) => other?.id === font!.id) === index,
  );
}
