import { existsSync } from "node:fs";
import { join } from "node:path";

// The shapes of media/procodrr-color.svg and media/veolms.svg: a panel loads no file.
const PROCODRR = `<path fill="#795CED" d="M13.778 23.2078C7.58767 23.2078 0.199219 27.4013 0.199219 36.2873C0.199219 45.1734 6.98861 49.3669 13.778 49.3669H71.4879C71.4879 49.3669 85.8654 51.7633 85.8654 66.1407C85.8654 80.5182 71.4879 82.9145 71.4879 82.9145H54.9137C46.7265 82.9145 39.9371 86.9083 39.9371 95.994C39.9371 105.08 47.725 109.074 54.9137 109.074H71.4879C87.8623 109.074 112.224 94.2968 112.224 66.1407C112.224 37.9846 87.8623 23.2078 71.4879 23.2078H13.778Z"/><path fill="#459BD5" d="M8.33206e-08 75.3264V142.422C0 148.213 6.19035 155.202 13.1794 155.202C20.1685 155.202 26.3589 150.01 26.3589 142.422V75.3264C26.3589 68.3373 20.7676 62.5464 13.1794 62.5464C5.59128 62.5464 8.33206e-08 69.5355 8.33206e-08 75.3264Z"/>`;
const VEOLMS = `<path d="M4 5l8 14 8-14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

/** The logo inline, for a panel: ProCodrr's two colours, else the text colour. */
export function logoSvg(name: string, size = 16): string {
  const [box, paths] =
    name === "procodrr"
      ? ["-21.9 23.2 156 132", PROCODRR]
      : ["0 0 24 24", VEOLMS];
  return `<svg width="${size}" height="${size}" viewBox="${box}" aria-hidden="true" focusable="false">${paths}</svg>`;
}

/** The logo file for a tab or a terminal: the coloured one where the build has one.
 *  VS Code draws it as an image, so it cannot take the theme's colour. */
export function logoFile(extensionPath: string, name: string): string {
  const colour = join(extensionPath, "media", `${name}-color.svg`);
  return existsSync(colour)
    ? colour
    : join(extensionPath, "media", `${name}.svg`);
}
