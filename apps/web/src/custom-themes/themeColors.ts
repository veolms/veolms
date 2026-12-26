import { CSS_NAMED_COLORS } from "@veolms/contracts/css-colors";

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * The color parser, kept self-contained so the document head can run the same
 * validation before React starts (`customThemeBootstrap.ts`). It must not
 * reference module-level bindings: every dependency is passed in, because the
 * head embeds `parseThemeColorCore.toString()`.
 */
export function parseThemeColorCore(
  value: string,
  allowComputedSrgb: boolean,
  namedColors: Readonly<Record<string, string>>,
): Rgba | null {
  function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  function isCssWhitespace(character: string | undefined): boolean {
    return (
      character === " " ||
      character === "\t" ||
      character === "\n" ||
      character === "\r" ||
      character === "\f"
    );
  }

  function trimCssWhitespace(value: string): string {
    let start = 0;
    let end = value.length;
    while (start < end && isCssWhitespace(value[start])) start += 1;
    while (end > start && isCssWhitespace(value[end - 1])) end -= 1;
    return value.slice(start, end);
  }

  function splitCssWhitespace(value: string): string[] {
    return value.split(/[ \t\n\r\f]+/u).filter(Boolean);
  }

  function parseNumber(value: string): number | null {
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(value)) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function parseAlpha(value: string | undefined): number | null {
    if (value === undefined) return 1;
    if (value.endsWith("%")) {
      const percentage = parseNumber(value.slice(0, -1));
      return percentage === null ? null : clamp(percentage / 100, 0, 1);
    }
    const number = parseNumber(value);
    return number === null ? null : clamp(number, 0, 1);
  }

  function parseHexColor(value: string): Rgba | null {
    const hex = value.slice(1);
    if (!/^[0-9a-f]+$/iu.test(hex)) return null;
    const expand = (part: string) =>
      part.length === 1 ? `${part}${part}` : part;
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: parseInt(expand(hex[0]!), 16),
        g: parseInt(expand(hex[1]!), 16),
        b: parseInt(expand(hex[2]!), 16),
        a: hex.length === 4 ? parseInt(expand(hex[3]!), 16) / 255 : 1,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
    return null;
  }

  function channelValue(value: string, max: number): number | null {
    if (value.endsWith("%")) {
      const percentage = parseNumber(value.slice(0, -1));
      return percentage === null
        ? null
        : clamp((percentage / 100) * max, 0, max);
    }
    const number = parseNumber(value);
    return number === null ? null : clamp(number, 0, max);
  }

  function hslToRgb(
    hue: number,
    saturation: number,
    lightness: number,
  ): { r: number; g: number; b: number } {
    const h = ((hue % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = lightness - c / 2;
    const [r, g, b] =
      h < 60
        ? [c, x, 0]
        : h < 120
          ? [x, c, 0]
          : h < 180
            ? [0, c, x]
            : h < 240
              ? [0, x, c]
              : h < 300
                ? [x, 0, c]
                : [c, 0, x];
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255),
    };
  }

  function parseFunctionalColor(
    name: string,
    body: string,
    allowComputedSrgb: boolean,
  ): Rgba | null {
    const trimmed = trimCssWhitespace(body);
    if (!trimmed) return null;
    let channels: string[];
    let alpha: string | undefined;
    const legacy = trimmed.includes(",");

    if (legacy) {
      if (trimmed.includes("/") || name === "color") return null;
      const parts = trimmed.split(",").map(trimCssWhitespace);
      if (parts.length !== 3 && parts.length !== 4) return null;
      if (parts.some((part) => part.length === 0)) return null;
      channels = parts.slice(0, 3);
      alpha = parts[3];
    } else {
      const slashParts = trimmed.split("/");
      if (slashParts.length > 2) return null;
      channels = splitCssWhitespace(slashParts[0]!);
      if (channels.length !== 3) {
        const srgb = name === "color" && channels[0]?.toLowerCase() === "srgb";
        if (!srgb || channels.length !== 4) return null;
      }
      alpha =
        slashParts[1] === undefined
          ? undefined
          : trimCssWhitespace(slashParts[1]);
      if (alpha !== undefined && alpha.length === 0) return null;
    }

    if (name === "rgb" || name === "rgba") {
      if (legacy) {
        const percentages = channels.map((channel) => channel.endsWith("%"));
        if (percentages.some(Boolean) && !percentages.every(Boolean))
          return null;
      }
      const [r, g, b] = channels.map((channel) => channelValue(channel, 255));
      const opacity = parseAlpha(alpha);
      if (r == null || g == null || b == null || opacity === null) return null;
      return { r, g, b, a: opacity };
    }

    if (name === "hsl" || name === "hsla") {
      const hue = parseNumber(
        channels[0]!.toLowerCase().endsWith("deg")
          ? channels[0]!.slice(0, -3)
          : channels[0]!,
      );
      if (legacy) {
        // Legacy comma hsl()/hsla() requires percentage saturation and
        // lightness; hsl(0, 100, 50) is not valid CSS.
        if (!channels[1]!.endsWith("%") || !channels[2]!.endsWith("%")) {
          return null;
        }
      }
      const saturation = channelValue(channels[1]!, 100);
      const lightness = channelValue(channels[2]!, 100);
      const opacity = parseAlpha(alpha);
      if (
        hue === null ||
        saturation === null ||
        lightness === null ||
        opacity === null
      ) {
        return null;
      }
      return {
        ...hslToRgb(hue, saturation / 100, lightness / 100),
        a: opacity,
      };
    }

    if (name === "color") {
      if (!allowComputedSrgb) return null;
      // Computed color-mix() values serialize as `color(srgb r g b / a)`.
      const [space, ...values] = channels;
      if (space?.toLowerCase() !== "srgb" || values.length !== 3) return null;
      const [r, g, b] = values.map((value) => parseNumber(value));
      const opacity = parseAlpha(alpha);
      if (r == null || g == null || b == null || opacity === null) return null;
      return {
        r: clamp(r, 0, 1) * 255,
        g: clamp(g, 0, 1) * 255,
        b: clamp(b, 0, 1) * 255,
        a: opacity,
      };
    }

    return null;
  }

  function parseColorValue(
    value: string,
    allowComputedSrgb: boolean,
  ): Rgba | null {
    const trimmed = trimCssWhitespace(value);
    if (!trimmed || trimmed !== value) {
      if (!allowComputedSrgb) return null;
    }
    if (!trimmed) return null;
    if (trimmed.toLowerCase() === "transparent") {
      return { r: 0, g: 0, b: 0, a: 0 };
    }
    if (trimmed.startsWith("#")) return parseHexColor(trimmed);
    const functional = /^([a-z]+)\(([\s\S]*)\)$/iu.exec(trimmed);
    if (!functional) {
      const key = trimmed.toLowerCase();
      const named = Object.prototype.hasOwnProperty.call(namedColors, key)
        ? namedColors[key]
        : undefined;
      return named ? parseHexColor(named) : null;
    }
    const name = functional[1]!.toLowerCase();
    if (allowComputedSrgb) {
      if (
        name !== "rgb" &&
        name !== "rgba" &&
        name !== "hsl" &&
        name !== "hsla" &&
        name !== "color"
      ) {
        return null;
      }
    } else if (
      name !== "rgb" &&
      name !== "rgba" &&
      name !== "hsl" &&
      name !== "hsla"
    ) {
      return null;
    }
    return parseFunctionalColor(name, functional[2]!, allowComputedSrgb);
  }

  return parseColorValue(value, allowComputedSrgb);
}

/**
 * Parses a color as a learner may write it in settings.json. This accepts
 * the same forms as the theme contract (hex, rgb/rgba, hsl/hsla, CSS names,
 * transparent); computed-only `color(srgb …)` is reserved for palette reads.
 */
export function parseThemeColor(value: string): Rgba | null {
  return parseThemeColorCore(value, false, CSS_NAMED_COLORS);
}

/**
 * Reads any color a browser computed (including `color(srgb …)` from a
 * `color-mix()`) and writes it in a form the theme contract accepts:
 * `rgb()`/`rgba()`/`transparent`. Returns null for a value that cannot be
 * read.
 */
export function serializeThemeColor(value: string): string | null {
  const parsed = parseThemeColorCore(value, true, CSS_NAMED_COLORS);
  if (!parsed) return null;
  if (parsed.a <= 0) return "transparent";
  const clampChannel = (part: number) => Math.min(255, Math.max(0, part));
  const r = Math.round(clampChannel(parsed.r));
  const g = Math.round(clampChannel(parsed.g));
  const b = Math.round(clampChannel(parsed.b));
  if (parsed.a >= 1) return `rgb(${r}, ${g}, ${b})`;
  const alpha = Math.round(Math.min(1, Math.max(0, parsed.a)) * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** The color a translucent foreground shows over an opaque background. */
function composite(foreground: Rgba, background: Rgba): Rgba {
  const alpha = foreground.a + background.a * (1 - foreground.a);
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 1 };
  return {
    r:
      (foreground.r * foreground.a +
        background.r * background.a * (1 - foreground.a)) /
      alpha,
    g:
      (foreground.g * foreground.a +
        background.g * background.a * (1 - foreground.a)) /
      alpha,
    b:
      (foreground.b * foreground.a +
        background.b * background.a * (1 - foreground.a)) /
      alpha,
    a: alpha,
  };
}

function relativeLuminance(color: Rgba): number {
  const channel = (value: number) => {
    const normalized = Math.min(255, Math.max(0, value)) / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel(color.r) +
    0.7152 * channel(color.g) +
    0.0722 * channel(color.b)
  );
}

export function contrastRatio(
  foreground: string,
  background: string,
): number | null {
  const front = parseThemeColor(foreground);
  const back = parseThemeColor(background);
  if (!front || !back) return null;
  const backgroundOpaque =
    back.a < 1 ? composite(back, { r: 255, g: 255, b: 255, a: 1 }) : back;
  const frontOpaque = front.a < 1 ? composite(front, backgroundOpaque) : front;
  const lighter = Math.max(
    relativeLuminance(frontOpaque),
    relativeLuminance(backgroundOpaque),
  );
  const darker = Math.min(
    relativeLuminance(frontOpaque),
    relativeLuminance(backgroundOpaque),
  );
  return (lighter + 0.05) / (darker + 0.05);
}
