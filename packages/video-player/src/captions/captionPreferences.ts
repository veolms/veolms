import { useSyncExternalStore, type CSSProperties } from "react";

export const CAPTION_STYLE_STORAGE_KEY = "veolms-player-caption-style";
export const CAPTION_LAYOUT_STORAGE_KEY = "veolms-player-subtitle-layout";

export type CaptionFontFamilyId =
  | "monospaced-serif"
  | "proportional-serif"
  | "monospaced-sans"
  | "proportional-sans"
  | "casual"
  | "cursive"
  | "small-caps";

export type CaptionColorId =
  | "white"
  | "yellow"
  | "green"
  | "cyan"
  | "blue"
  | "magenta"
  | "red"
  | "black";

export type CaptionEdgeStyleId =
  | "none"
  | "drop-shadow"
  | "raised"
  | "depressed"
  | "outline";

export type CaptionFontSizePercent = 50 | 75 | 100 | 150 | 200 | 300 | 400;
export type CaptionOpacityPercent = 0 | 25 | 50 | 75 | 100;
export type CaptionFontOpacityPercent = 25 | 50 | 75 | 100;

export interface CaptionStyle {
  fontFamily: CaptionFontFamilyId;
  fontColor: CaptionColorId;
  fontSize: CaptionFontSizePercent;
  fontOpacity: CaptionFontOpacityPercent;
  backgroundColor: CaptionColorId;
  backgroundOpacity: CaptionOpacityPercent;
  windowColor: CaptionColorId;
  windowOpacity: CaptionOpacityPercent;
  edgeStyle: CaptionEdgeStyleId;
}

export interface CaptionLayout {
  x: number;
  y: number;
  scale: number;
}

export const MIN_SUBTITLE_SCALE = 0.6;
export const MAX_SUBTITLE_SCALE = 2;

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontFamily: "proportional-sans",
  fontColor: "white",
  fontSize: 100,
  fontOpacity: 100,
  backgroundColor: "black",
  backgroundOpacity: 75,
  windowColor: "black",
  windowOpacity: 0,
  edgeStyle: "none",
};

export const DEFAULT_CAPTION_LAYOUT: CaptionLayout = { x: 0, y: 0, scale: 1 };

export const CAPTION_FONT_FAMILIES: readonly {
  id: CaptionFontFamilyId;
  label: string;
  css: string;
  fontVariant?: string;
}[] = [
  {
    id: "monospaced-serif",
    label: "Monospaced Serif",
    css: '"Courier New", Courier, "Nimbus Mono L", "Cutive Mono", monospace',
  },
  {
    id: "proportional-serif",
    label: "Proportional Serif",
    css: '"Times New Roman", Times, Georgia, Cambria, "PT Serif Caption", serif',
  },
  {
    id: "monospaced-sans",
    label: "Monospaced Sans-Serif",
    css: '"DejaVu Sans Mono", "Lucida Console", Monaco, Consolas, "PT Mono", monospace',
  },
  {
    id: "proportional-sans",
    label: "Proportional Sans-Serif",
    css: 'Roboto, "YouTube Noto", "Arial Unicode Ms", Arial, Helvetica, Verdana, "PT Sans Caption", sans-serif',
  },
  {
    id: "casual",
    label: "Casual",
    css: '"Comic Sans MS", Impact, Handlee, fantasy',
  },
  {
    id: "cursive",
    label: "Cursive",
    css: '"Monotype Corsiva", "URW Chancery L", "Apple Chancery", "Dancing Script", cursive',
  },
  {
    id: "small-caps",
    label: "Small Capitals",
    css: 'Arial, Helvetica, Verdana, "Marcellus SC", sans-serif',
    fontVariant: "small-caps",
  },
];

export const CAPTION_COLORS: readonly {
  id: CaptionColorId;
  label: string;
  hex: string;
  rgb: readonly [number, number, number];
}[] = [
  { id: "white", label: "White", hex: "#FFFFFF", rgb: [255, 255, 255] },
  { id: "yellow", label: "Yellow", hex: "#FFFF00", rgb: [255, 255, 0] },
  { id: "green", label: "Green", hex: "#00FF00", rgb: [0, 255, 0] },
  { id: "cyan", label: "Cyan", hex: "#00FFFF", rgb: [0, 255, 255] },
  { id: "blue", label: "Blue", hex: "#0000FF", rgb: [0, 0, 255] },
  { id: "magenta", label: "Magenta", hex: "#FF00FF", rgb: [255, 0, 255] },
  { id: "red", label: "Red", hex: "#FF0000", rgb: [255, 0, 0] },
  { id: "black", label: "Black", hex: "#080808", rgb: [8, 8, 8] },
];

export const CAPTION_FONT_SIZES: readonly CaptionFontSizePercent[] = [
  50, 75, 100, 150, 200, 300, 400,
];

export const CAPTION_OPACITIES: readonly CaptionOpacityPercent[] = [
  0, 25, 50, 75, 100,
];

export const CAPTION_FONT_OPACITIES: readonly CaptionFontOpacityPercent[] = [
  25, 50, 75, 100,
];

export const CAPTION_EDGE_STYLES: readonly {
  id: CaptionEdgeStyleId;
  label: string;
  textShadow: string;
}[] = [
  { id: "none", label: "None", textShadow: "none" },
  {
    id: "drop-shadow",
    label: "Drop Shadow",
    textShadow:
      "rgb(34, 34, 34) 1.86389px 1.86389px 2.79583px, rgb(34, 34, 34) 1.86389px 1.86389px 3.72778px, rgb(34, 34, 34) 1.86389px 1.86389px 4.65972px",
  },
  {
    id: "raised",
    label: "Raised",
    textShadow:
      "rgb(34, 34, 34) 1px 1px, rgb(34, 34, 34) 2px 2px",
  },
  {
    id: "depressed",
    label: "Depressed",
    textShadow:
      "rgb(204, 204, 204) 1px 1px, rgb(34, 34, 34) -1px -1px",
  },
  {
    id: "outline",
    label: "Outline",
    textShadow:
      "rgb(34, 34, 34) 0 0 1.86px, rgb(34, 34, 34) 0 0 1.86px, rgb(34, 34, 34) 0 0 1.86px, rgb(34, 34, 34) 0 0 1.86px, rgb(34, 34, 34) 0 0 1.86px",
  },
];

export type CaptionOptionKey =
  | "fontFamily"
  | "fontColor"
  | "fontSize"
  | "backgroundColor"
  | "backgroundOpacity"
  | "windowColor"
  | "windowOpacity"
  | "edgeStyle"
  | "fontOpacity";

export const CAPTION_OPTION_META: readonly {
  key: CaptionOptionKey;
  label: string;
}[] = [
  { key: "fontFamily", label: "Font family" },
  { key: "fontColor", label: "Font color" },
  { key: "fontSize", label: "Font size" },
  { key: "backgroundColor", label: "Background color" },
  { key: "backgroundOpacity", label: "Background opacity" },
  { key: "windowColor", label: "Window color" },
  { key: "windowOpacity", label: "Window opacity" },
  { key: "edgeStyle", label: "Character edge style" },
  { key: "fontOpacity", label: "Font opacity" },
];

export function formatCaptionOptionValue(
  style: CaptionStyle,
  key: CaptionOptionKey,
): string {
  switch (key) {
    case "fontFamily":
      return (
        CAPTION_FONT_FAMILIES.find((item) => item.id === style.fontFamily)
          ?.label ?? "Proportional Sans-Serif"
      );
    case "fontColor":
      return (
        CAPTION_COLORS.find((item) => item.id === style.fontColor)?.label ??
        "White"
      );
    case "backgroundColor":
      return (
        CAPTION_COLORS.find((item) => item.id === style.backgroundColor)
          ?.label ?? "Black"
      );
    case "windowColor":
      return (
        CAPTION_COLORS.find((item) => item.id === style.windowColor)?.label ??
        "Black"
      );
    case "fontSize":
      return `${style.fontSize}%`;
    case "backgroundOpacity":
      return `${style.backgroundOpacity}%`;
    case "windowOpacity":
      return `${style.windowOpacity}%`;
    case "fontOpacity":
      return `${style.fontOpacity}%`;
    case "edgeStyle":
      return (
        CAPTION_EDGE_STYLES.find((item) => item.id === style.edgeStyle)?.label ??
        "None"
      );
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampCaptionLayout(layout: CaptionLayout): CaptionLayout {
  return {
    x: clamp(layout.x, -0.45, 0.45),
    y: clamp(layout.y, -0.82, 0.04),
    scale: clamp(layout.scale, MIN_SUBTITLE_SCALE, MAX_SUBTITLE_SCALE),
  };
}

function rgba(colorId: CaptionColorId, opacityPercent: number): string {
  const color =
    CAPTION_COLORS.find((item) => item.id === colorId) ?? CAPTION_COLORS[0]!;
  const alpha = clamp(opacityPercent / 100, 0, 1);
  return `rgba(${color.rgb[0]}, ${color.rgb[1]}, ${color.rgb[2]}, ${alpha})`;
}

export function captionStyleToCssVars(style: CaptionStyle): CSSProperties {
  const family =
    CAPTION_FONT_FAMILIES.find((item) => item.id === style.fontFamily) ??
    CAPTION_FONT_FAMILIES[3]!;
  const edge =
    CAPTION_EDGE_STYLES.find((item) => item.id === style.edgeStyle) ??
    CAPTION_EDGE_STYLES[0]!;
  return {
    "--video-player-caption-font-family": family.css,
    "--video-player-caption-font-variant": family.fontVariant ?? "normal",
    "--video-player-caption-font-scale": String(style.fontSize / 100),
    "--video-player-caption-color": rgba(style.fontColor, style.fontOpacity),
    "--video-player-caption-bg": rgba(
      style.backgroundColor,
      style.backgroundOpacity,
    ),
    "--video-player-caption-window-bg": rgba(
      style.windowColor,
      style.windowOpacity,
    ),
    "--video-player-caption-text-shadow": edge.textShadow,
  } as CSSProperties;
}

function normalizeStyle(input: Partial<CaptionStyle> | null): CaptionStyle {
  if (!input || typeof input !== "object") return DEFAULT_CAPTION_STYLE;
  const isFamily = CAPTION_FONT_FAMILIES.some((f) => f.id === input.fontFamily);
  const isColor = (v: unknown): v is CaptionColorId =>
    CAPTION_COLORS.some((c) => c.id === v);
  const isSize = (v: unknown): v is CaptionFontSizePercent =>
    CAPTION_FONT_SIZES.includes(v as CaptionFontSizePercent);
  const isOpacity = (v: unknown): v is CaptionOpacityPercent =>
    CAPTION_OPACITIES.includes(v as CaptionOpacityPercent);
  const isFontOpacity = (v: unknown): v is CaptionFontOpacityPercent =>
    CAPTION_FONT_OPACITIES.includes(v as CaptionFontOpacityPercent);
  const isEdge = CAPTION_EDGE_STYLES.some((e) => e.id === input.edgeStyle);
  return {
    fontFamily: isFamily
      ? input.fontFamily!
      : DEFAULT_CAPTION_STYLE.fontFamily,
    fontColor: isColor(input.fontColor)
      ? input.fontColor
      : DEFAULT_CAPTION_STYLE.fontColor,
    fontSize: isSize(input.fontSize)
      ? input.fontSize
      : DEFAULT_CAPTION_STYLE.fontSize,
    fontOpacity: isFontOpacity(input.fontOpacity)
      ? input.fontOpacity
      : DEFAULT_CAPTION_STYLE.fontOpacity,
    backgroundColor: isColor(input.backgroundColor)
      ? input.backgroundColor
      : DEFAULT_CAPTION_STYLE.backgroundColor,
    backgroundOpacity: isOpacity(input.backgroundOpacity)
      ? input.backgroundOpacity
      : DEFAULT_CAPTION_STYLE.backgroundOpacity,
    windowColor: isColor(input.windowColor)
      ? input.windowColor
      : DEFAULT_CAPTION_STYLE.windowColor,
    windowOpacity: isOpacity(input.windowOpacity)
      ? input.windowOpacity
      : DEFAULT_CAPTION_STYLE.windowOpacity,
    edgeStyle: isEdge ? input.edgeStyle! : DEFAULT_CAPTION_STYLE.edgeStyle,
  };
}

let cachedStyle: CaptionStyle | null = null;
let cachedLayout: CaptionLayout | null = null;
const styleListeners = new Set<() => void>();
const layoutListeners = new Set<() => void>();

export function getCaptionStyle(): CaptionStyle {
  if (cachedStyle) return cachedStyle;
  if (typeof window === "undefined") return DEFAULT_CAPTION_STYLE;
  try {
    const raw = window.localStorage.getItem(CAPTION_STYLE_STORAGE_KEY);
    cachedStyle = raw
      ? normalizeStyle(JSON.parse(raw) as Partial<CaptionStyle>)
      : DEFAULT_CAPTION_STYLE;
  } catch {
    cachedStyle = DEFAULT_CAPTION_STYLE;
  }
  return cachedStyle;
}

export function setCaptionStyle(next: Partial<CaptionStyle>): CaptionStyle {
  const updated = normalizeStyle({ ...getCaptionStyle(), ...next });
  cachedStyle = updated;
  try {
    window.localStorage.setItem(
      CAPTION_STYLE_STORAGE_KEY,
      JSON.stringify(updated),
    );
  } catch {
    // Kept in memory for this visit only.
  }
  styleListeners.forEach((listener) => listener());
  return updated;
}

export function resetCaptionPreferences(): void {
  cachedStyle = DEFAULT_CAPTION_STYLE;
  cachedLayout = DEFAULT_CAPTION_LAYOUT;
  try {
    window.localStorage.removeItem(CAPTION_STYLE_STORAGE_KEY);
    window.localStorage.removeItem(CAPTION_LAYOUT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
  styleListeners.forEach((listener) => listener());
  layoutListeners.forEach((listener) => listener());
}

export function getCaptionLayout(): CaptionLayout {
  if (cachedLayout) return cachedLayout;
  if (typeof window === "undefined") return DEFAULT_CAPTION_LAYOUT;
  try {
    const raw = window.localStorage.getItem(CAPTION_LAYOUT_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<CaptionLayout>) : null;
    cachedLayout = parsed
      ? clampCaptionLayout({
          x: Number(parsed.x) || 0,
          y: Number(parsed.y) || 0,
          scale: Number(parsed.scale) || 1,
        })
      : DEFAULT_CAPTION_LAYOUT;
  } catch {
    cachedLayout = DEFAULT_CAPTION_LAYOUT;
  }
  return cachedLayout;
}

export function setCaptionLayout(
  next: CaptionLayout,
  persist = true,
): CaptionLayout {
  const clamped = clampCaptionLayout(next);
  cachedLayout = clamped;
  if (persist) {
    try {
      window.localStorage.setItem(
        CAPTION_LAYOUT_STORAGE_KEY,
        JSON.stringify(clamped),
      );
    } catch {
      // Kept in memory for this visit only.
    }
  }
  layoutListeners.forEach((listener) => listener());
  return clamped;
}

function subscribeStyle(listener: () => void): () => void {
  styleListeners.add(listener);
  return () => styleListeners.delete(listener);
}

function subscribeLayout(listener: () => void): () => void {
  layoutListeners.add(listener);
  return () => layoutListeners.delete(listener);
}

export function useCaptionStyle(): CaptionStyle {
  return useSyncExternalStore(
    subscribeStyle,
    getCaptionStyle,
    () => DEFAULT_CAPTION_STYLE,
  );
}

export function useCaptionLayout(): CaptionLayout {
  return useSyncExternalStore(
    subscribeLayout,
    getCaptionLayout,
    () => DEFAULT_CAPTION_LAYOUT,
  );
}
