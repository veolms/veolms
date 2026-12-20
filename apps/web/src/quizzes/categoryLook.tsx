import type { QuizQuestionCategory } from "@veolms/contracts";
// The category colours (and the field line of an unlit bar) are tokens in
// this small sheet, not the whole lesson editor kit.
import "../components/lesson-editor/field-tokens.css";

/**
 * How each question category looks: a ranked set of bars and a glow, so the
 * words are never the only sign. Used by the category control, learner
 * chips and the summaries (spec: category glow).
 */
export const CATEGORY_LOOK: Record<
  QuizQuestionCategory,
  {
    /** The category's name colour. */
    text: string;
    /** The lit bars' colour. */
    bar: string;
    /** Strength (0 to 1) of the glow around the chosen category. */
    glow: number;
    /** How many of the three bars are lit. */
    bars: 1 | 2 | 3;
  }
> = {
  core: {
    text: "var(--le-cat-core-text)",
    bar: "var(--le-cat-core-bar)",
    glow: 0.4,
    bars: 3,
  },
  important: {
    text: "var(--le-cat-important-text)",
    bar: "var(--le-cat-important-bar)",
    glow: 0.32,
    bars: 2,
  },
  optional: {
    text: "var(--le-cat-optional-text)",
    bar: "var(--le-cat-optional-bar)",
    glow: 0.24,
    bars: 1,
  },
};

/** The glow around a category: a thin ring and a soft halo. */
export function categoryGlow(category: QuizQuestionCategory): string {
  const { bar, glow } = CATEGORY_LOOK[category];
  return `0 0 0 1px color-mix(in srgb, ${bar} 55%, transparent), 0 0 22px color-mix(in srgb, ${bar} ${Math.round(glow * 100)}%, transparent)`;
}

const BARS = [
  { x: 1, y: 9, height: 5 },
  { x: 6.5, y: 5, height: 9 },
  { x: 12, y: 1, height: 13 },
] as const;

/** Three rising bars; as many are lit as the category is important. */
export function CategoryBars({ category }: { category: QuizQuestionCategory }) {
  const { bar, bars } = CATEGORY_LOOK[category];
  return (
    <svg
      width="16"
      height="14"
      viewBox="0 0 16 14"
      aria-hidden="true"
      className="shrink-0"
    >
      {BARS.map((item, index) => (
        <rect
          key={item.x}
          x={item.x}
          y={item.y}
          width="3"
          height={item.height}
          rx="1"
          fill={index < bars ? bar : "var(--le-field-line-hover)"}
        />
      ))}
    </svg>
  );
}
