/**
 * A small drawing of a section layout for the Design tab's layout picker:
 * grey bars for text, a tinted block for pictures and cards, a dot for the
 * button. Drawn in the editor's own colours, not the theme's.
 */

const TEXT = "color-mix(in srgb, currentColor 40%, transparent)";
const SOFT = "color-mix(in srgb, currentColor 16%, transparent)";
const ACCENT = "var(--accent)";

type Shape = [
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  r?: number,
];

const INK = "currentColor";

const LAYOUTS: Record<string, Shape[]> = {
  "hero:editorial": [
    [0, 44, 100, 12, SOFT, 0],
    [8, 10, 44, 7, TEXT],
    [8, 20, 34, 7, TEXT],
    [8, 32, 26, 3, SOFT],
    [8, 39, 14, 5, ACCENT, 2],
    [62, 6, 28, 44, SOFT, 2],
  ],
  "hero:spotlight": [
    [20, 0, 60, 30, "color-mix(in srgb, var(--accent) 22%, transparent)", 30],
    [36, 6, 28, 3, SOFT, 1.5],
    [22, 12, 56, 7, TEXT],
    [40, 23, 20, 5, ACCENT, 2.5],
    [18, 32, 64, 22, SOFT, 3],
  ],
  "hero:poster": [
    [0, 0, 100, 56, "color-mix(in srgb, currentColor 26%, transparent)", 0],
    [8, 26, 40, 7, INK],
    [8, 36, 30, 7, INK],
    [62, 28, 30, 16, SOFT, 3],
    [0, 48, 100, 1, SOFT, 0],
  ],
  "hero:wordmark": [
    [4, 8, 92, 18, TEXT, 1],
    [38, 16, 24, 40, SOFT, 12],
    [6, 40, 24, 4, TEXT],
    [6, 47, 16, 4, TEXT],
    [72, 44, 20, 6, ACCENT, 2],
  ],
  "hero:chips": [
    [8, 14, 36, 6, TEXT],
    [8, 24, 28, 3, SOFT],
    [8, 32, 16, 6, ACCENT, 3],
    [60, 6, 26, 46, SOFT, 13],
    [50, 12, 22, 6, INK, 3],
    [74, 30, 20, 6, INK, 3],
  ],
  "features:stack": [
    [10, 6, 80, 40, SOFT, 4],
    [14, 12, 72, 40, "color-mix(in srgb, var(--accent) 45%, transparent)", 4],
    [18, 18, 64, 38, TEXT, 4],
  ],
  "features:index": [
    [6, 8, 6, 3, SOFT],
    [16, 6, 50, 7, TEXT],
    [6, 22, 6, 3, SOFT],
    [16, 20, 40, 7, SOFT],
    [6, 36, 6, 3, SOFT],
    [16, 34, 46, 7, SOFT],
    [6, 16, 88, 0.8, SOFT, 0],
    [6, 30, 88, 0.8, SOFT, 0],
    [6, 44, 88, 0.8, SOFT, 0],
  ],
  "faq:split": [
    [6, 10, 34, 8, TEXT],
    [6, 21, 26, 8, TEXT],
    [48, 10, 46, 3, SOFT],
    [48, 22, 46, 3, SOFT],
    [48, 34, 46, 3, SOFT],
    [90, 8, 5, 6, ACCENT, 1],
  ],
  "faq:chat": [
    [46, 6, 46, 9, ACCENT, 4.5],
    [8, 19, 6, 6, TEXT, 3],
    [17, 18, 52, 10, SOFT, 5],
    [52, 33, 40, 9, ACCENT, 4.5],
    [8, 46, 6, 6, TEXT, 3],
    [17, 45, 44, 9, SOFT, 4.5],
  ],
  "stats:strip": [
    [4, 14, 92, 0.8, SOFT, 0],
    [4, 42, 92, 0.8, SOFT, 0],
    [8, 20, 18, 10, TEXT],
    [8, 34, 14, 3, SOFT],
    [33, 16, 0.8, 24, SOFT, 0],
    [38, 20, 18, 10, TEXT],
    [63, 16, 0.8, 24, SOFT, 0],
    [68, 20, 18, 10, TEXT],
  ],
  "stats:stairs": [
    [44, 8, 56, 12, SOFT, 6],
    [28, 22, 72, 12, "color-mix(in srgb, var(--accent) 45%, transparent)", 6],
    [12, 36, 88, 12, ACCENT, 6],
    [8, 8, 26, 5, TEXT],
  ],
  "pricing:lifted": [
    [8, 14, 26, 34, SOFT, 3],
    [37, 6, 26, 48, TEXT, 3],
    [66, 14, 26, 34, SOFT, 3],
    [42, 14, 14, 6, "var(--accent)", 2],
  ],
  "pricing:receipt": [
    [30, 4, 40, 46, SOFT, 2],
    [35, 10, 30, 3, TEXT],
    [35, 18, 26, 2, SOFT],
    [35, 23, 26, 2, SOFT],
    [35, 30, 18, 7, TEXT],
    [35, 41, 30, 5, ACCENT, 2],
  ],
  "footer:wordmark": [
    [6, 8, 24, 4, TEXT],
    [56, 8, 14, 3, SOFT],
    [76, 8, 14, 3, SOFT],
    [4, 30, 92, 22, TEXT, 1],
  ],
  boxes: [
    [26, 6, 48, 4, TEXT],
    [14, 18, 16, 20, SOFT, 2],
    [33, 18, 16, 20, SOFT, 2],
    [52, 18, 16, 20, SOFT, 2],
    [71, 18, 16, 20, SOFT, 2],
    [40, 44, 20, 6, ACCENT, 3],
  ],
  badge: [
    [10, 10, 34, 34, ACCENT, 17],
    [52, 16, 38, 6, TEXT],
    [52, 26, 34, 3, SOFT],
    [52, 33, 30, 3, SOFT],
  ],
  wide: [
    [30, 6, 40, 4, TEXT],
    [14, 14, 72, 38, SOFT, 3],
    [44, 27, 12, 12, ACCENT, 6],
  ],
  masonry: [
    [8, 8, 26, 22, SOFT, 2],
    [8, 33, 26, 15, SOFT, 2],
    [37, 8, 26, 14, SOFT, 2],
    [37, 25, 26, 23, SOFT, 2],
    [66, 8, 26, 26, SOFT, 2],
    [66, 37, 26, 11, SOFT, 2],
  ],
  narrow: [
    [26, 10, 30, 5, TEXT],
    [26, 20, 48, 3, SOFT],
    [26, 26, 46, 3, SOFT],
    [26, 32, 48, 3, SOFT],
    [26, 38, 30, 3, SOFT],
  ],
  bar: [
    [0, 38, 100, 18, SOFT, 0],
    [8, 44, 30, 5, TEXT],
    [72, 42, 20, 9, ACCENT, 4],
  ],
  gradient: [
    [0, 0, 100, 56, "color-mix(in srgb, var(--accent) 14%, transparent)", 0],
    [22, 12, 56, 7, TEXT],
    [30, 23, 40, 3, SOFT],
    [40, 31, 20, 6, ACCENT, 3],
  ],
  bento: [
    [8, 8, 40, 40, SOFT, 3],
    [51, 8, 19, 18, SOFT, 3],
    [73, 8, 19, 18, SOFT, 3],
    [51, 30, 41, 18, SOFT, 3],
  ],
  steps: [
    [10, 9, 7, 7, ACCENT, 3.5],
    [22, 11, 40, 3, TEXT],
    [10, 24, 7, 7, ACCENT, 3.5],
    [22, 26, 34, 3, TEXT],
    [10, 39, 7, 7, ACCENT, 3.5],
    [22, 41, 46, 3, TEXT],
  ],
  checklist: [
    [8, 12, 5, 5, ACCENT, 2.5],
    [16, 13, 26, 3, TEXT],
    [52, 12, 5, 5, ACCENT, 2.5],
    [60, 13, 26, 3, TEXT],
    [8, 27, 5, 5, ACCENT, 2.5],
    [16, 28, 26, 3, TEXT],
    [52, 27, 5, 5, ACCENT, 2.5],
    [60, 28, 26, 3, TEXT],
  ],
  wall: [
    [8, 8, 26, 20, SOFT, 3],
    [8, 31, 26, 17, SOFT, 3],
    [37, 8, 26, 14, SOFT, 3],
    [37, 25, 26, 23, SOFT, 3],
    [66, 8, 26, 24, SOFT, 3],
    [66, 35, 26, 13, SOFT, 3],
  ],
  marquee: [
    [30, 6, 40, 4, TEXT],
    [-8, 20, 30, 24, SOFT, 3],
    [26, 20, 30, 24, SOFT, 3],
    [60, 20, 30, 24, SOFT, 3],
    [94, 20, 30, 24, SOFT, 3],
  ],
  classic: [
    [8, 22, 18, 6, TEXT],
    [46, 23, 10, 3, SOFT],
    [59, 23, 10, 3, SOFT],
    [74, 20, 18, 9, ACCENT, 4],
  ],
  minimal: [
    [8, 22, 22, 6, TEXT],
    [74, 20, 18, 9, ACCENT, 4],
  ],
  inline: [
    [8, 16, 18, 9, ACCENT, 1],
    [8, 29, 18, 3, SOFT],
    [30, 16, 18, 9, ACCENT, 1],
    [30, 29, 18, 3, SOFT],
    [52, 16, 18, 9, ACCENT, 1],
    [52, 29, 18, 3, SOFT],
    [74, 16, 18, 9, ACCENT, 1],
    [74, 29, 18, 3, SOFT],
  ],
  band: [
    [0, 14, 100, 28, SOFT, 0],
    [10, 20, 16, 8, ACCENT, 1],
    [42, 20, 16, 8, ACCENT, 1],
    [74, 20, 16, 8, ACCENT, 1],
  ],
  single: [
    [28, 6, 44, 44, SOFT, 4],
    [36, 12, 18, 4, TEXT],
    [36, 20, 24, 7, ACCENT, 1],
    [36, 38, 28, 6, ACCENT, 3],
  ],
  left: [
    [8, 8, 30, 40, SOFT, 3],
    [46, 16, 38, 6, TEXT],
    [46, 26, 42, 3, SOFT],
    [46, 33, 20, 5, ACCENT, 2.5],
  ],
  right: [
    [62, 8, 30, 40, SOFT, 3],
    [8, 16, 38, 6, TEXT],
    [8, 26, 42, 3, SOFT],
    [8, 33, 20, 5, ACCENT, 2.5],
  ],
  centered: [
    [30, 10, 40, 5, TEXT],
    [22, 19, 56, 3, SOFT],
    [40, 27, 20, 6, ACCENT, 3],
    [20, 38, 60, 14, SOFT, 2],
  ],
  split: [
    [8, 14, 36, 5, TEXT],
    [8, 23, 30, 3, SOFT],
    [8, 31, 16, 6, ACCENT, 3],
    [54, 8, 38, 40, SOFT, 3],
  ],
  banner: [
    [8, 8, 70, 9, TEXT],
    [8, 21, 40, 3, SOFT],
    [8, 30, 84, 20, SOFT, 2],
  ],
  grid: [
    [8, 8, 30, 4, TEXT],
    [8, 20, 26, 26, SOFT, 3],
    [37, 20, 26, 26, SOFT, 3],
    [66, 20, 26, 26, SOFT, 3],
  ],
  cards: [
    [8, 8, 30, 4, TEXT],
    [8, 20, 26, 28, SOFT, 4],
    [37, 20, 26, 28, SOFT, 4],
    [66, 20, 26, 28, SOFT, 4],
    [12, 26, 8, 4, ACCENT, 2],
    [41, 26, 8, 4, ACCENT, 2],
    [70, 26, 8, 4, ACCENT, 2],
  ],
  list: [
    [8, 8, 30, 4, TEXT],
    [8, 18, 84, 8, SOFT, 2],
    [8, 29, 84, 8, SOFT, 2],
    [8, 40, 84, 8, SOFT, 2],
  ],
  row: [
    [8, 8, 30, 4, TEXT],
    [8, 20, 34, 28, SOFT, 3],
    [46, 20, 34, 28, SOFT, 3],
    [84, 20, 16, 28, SOFT, 3],
  ],
  spotlight: [
    [18, 8, 64, 6, TEXT],
    [30, 17, 40, 3, SOFT],
    [8, 28, 40, 20, SOFT, 3],
    [52, 28, 40, 20, SOFT, 3],
  ],
  accordion: [
    [8, 8, 30, 4, TEXT],
    [8, 18, 84, 7, SOFT, 2],
    [8, 28, 84, 7, SOFT, 2],
    [8, 38, 84, 7, SOFT, 2],
  ],
  columns: [
    [8, 8, 30, 4, TEXT],
    [8, 18, 40, 4, TEXT],
    [8, 25, 36, 3, SOFT],
    [52, 18, 40, 4, TEXT],
    [52, 25, 36, 3, SOFT],
    [8, 35, 40, 4, TEXT],
    [52, 35, 40, 4, TEXT],
  ],
  card: [
    [16, 8, 68, 40, SOFT, 4],
    [30, 16, 40, 5, TEXT],
    [26, 25, 48, 3, SOFT],
    [40, 33, 20, 6, ACCENT, 3],
  ],
  stack: [
    [38, 6, 24, 10, SOFT, 5],
    [22, 20, 56, 6, ACCENT, 3],
    [22, 29, 56, 6, ACCENT, 3],
    [22, 38, 56, 6, ACCENT, 3],
  ],
  pills: [
    [38, 6, 24, 10, SOFT, 5],
    [14, 22, 22, 7, ACCENT, 4],
    [39, 22, 22, 7, ACCENT, 4],
    [64, 22, 22, 7, ACCENT, 4],
    [26, 33, 22, 7, ACCENT, 4],
    [51, 33, 22, 7, ACCENT, 4],
  ],
  simple: [
    [8, 18, 30, 5, TEXT],
    [8, 27, 50, 3, SOFT],
    [70, 18, 22, 3, SOFT],
    [70, 25, 22, 3, SOFT],
  ],
  equal: [
    [8, 10, 39, 36, SOFT, 2],
    [53, 10, 39, 36, SOFT, 2],
    [12, 15, 22, 4, TEXT],
    [57, 15, 22, 4, TEXT],
  ],
  "wide-left": [
    [8, 10, 54, 36, SOFT, 2],
    [66, 10, 26, 36, SOFT, 2],
    [12, 15, 30, 4, TEXT],
  ],
  "wide-right": [
    [8, 10, 26, 36, SOFT, 2],
    [38, 10, 54, 36, SOFT, 2],
    [42, 15, 30, 4, TEXT],
  ],
  sidebar: [
    [8, 10, 62, 36, SOFT, 2],
    [12, 15, 34, 4, TEXT],
    [74, 10, 18, 36, SOFT, 2],
    [76, 30, 14, 6, ACCENT, 3],
  ],
};

export function LayoutThumb({
  type,
  layout,
}: {
  type?: string;
  layout: string;
}) {
  const shapes =
    (type ? LAYOUTS[`${type}:${layout}`] : undefined) ??
    LAYOUTS[layout] ??
    LAYOUTS.list!;
  return (
    <svg
      viewBox="0 0 100 56"
      className="block h-auto w-full"
      aria-hidden="true"
    >
      {shapes.map(([x, y, w, h, fill, r = 1.5], index) => (
        <rect key={index} x={x} y={y} width={w} height={h} rx={r} fill={fill} />
      ))}
    </svg>
  );
}
