import { useRef } from "react";
import {
  QUIZ_QUESTION_CATEGORY_LABELS,
  quizQuestionCategorySchema,
  type QuizQuestionCategory,
} from "@veolms/contracts";
import { CategoryBars, CATEGORY_LOOK, categoryGlow } from "./categoryLook";

// Plain React and Tailwind only: this file is reached from the main chunk,
// so it must not import `motion`.

/** The categories in the order they are offered and reviewed. */
export const QUESTION_CATEGORIES = quizQuestionCategorySchema.options;

/**
 * Where a category comes when missed answers are reviewed: "core" first,
 * then "important", "optional", and no category last.
 */
export function categoryRank(
  category: QuizQuestionCategory | null | undefined,
) {
  return category
    ? QUESTION_CATEGORIES.indexOf(category)
    : QUESTION_CATEGORIES.length;
}

/**
 * Picks a question's category, or none. A radio group of three segments
 * that light up with the category's colour and glow. The arrow keys move
 * between the three; pressing the chosen one again takes the category away
 * (null), which is not the same as any of them.
 */
export function CategoryPicker({
  value,
  onChange,
  name,
  touch = false,
}: {
  value: QuizQuestionCategory | null;
  onChange(next: QuizQuestionCategory | null): void;
  /** Tells this question's segments apart from another question's. */
  name: string;
  /**
   * The phone's look: "How important" over three equal 44px segments across
   * the width, without the bars.
   */
  touch?: boolean;
}) {
  const segments = useRef<(HTMLButtonElement | null)[]>([]);
  // One segment takes the Tab key: the chosen one, else the first.
  const tabbable = value ?? QUESTION_CATEGORIES[0];

  const move = (from: number, step: 1 | -1) => {
    const count = QUESTION_CATEGORIES.length;
    const to = (from + step + count) % count;
    onChange(QUESTION_CATEGORIES[to]!);
    segments.current[to]?.focus();
  };

  return (
    <div>
      <span
        id={`${name}-label`}
        className="mb-1.5 block text-xs font-semibold text-(--text-secondary)"
      >
        {touch ? "How important" : "Category"}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={`${name}-label`}
        className={`rounded-xl border border-(--le-field-line) bg-(--le-field) p-1 ${
          touch ? "grid grid-cols-3 gap-1" : "inline-flex flex-wrap gap-1.5"
        }`}
      >
        {QUESTION_CATEGORIES.map((category, index) => {
          const chosen = value === category;
          const look = CATEGORY_LOOK[category];
          return (
            <button
              key={category}
              ref={(node) => {
                segments.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={chosen}
              tabIndex={category === tabbable ? 0 : -1}
              onClick={() => onChange(chosen ? null : category)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                  event.preventDefault();
                  move(index, 1);
                } else if (
                  event.key === "ArrowLeft" ||
                  event.key === "ArrowUp"
                ) {
                  event.preventDefault();
                  move(index, -1);
                }
              }}
              style={
                chosen
                  ? {
                      color: look.text,
                      backgroundColor: `color-mix(in srgb, ${look.bar} 14%, transparent)`,
                      boxShadow: categoryGlow(category),
                    }
                  : undefined
              }
              className={`inline-flex ${touch ? "h-11 justify-center px-1 text-center leading-tight" : "h-9 px-3"} cursor-pointer items-center gap-2 rounded-lg text-sm font-semibold transition-[box-shadow,background-color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none ${
                chosen ? "" : "text-(--text) hover:bg-(--hover)"
              }`}
            >
              {touch ? null : <CategoryBars category={category} />}
              {QUIZ_QUESTION_CATEGORY_LABELS[category]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A question's category as a small chip: the name in the category's colour,
 * its bars, and a soft glow at the category's strength. Draws nothing for a
 * question without one. The words carry the meaning, not the colour.
 */
export function CategoryChip({
  category,
  className,
}: {
  category: QuizQuestionCategory | null | undefined;
  className?: string;
}) {
  if (!category) return null;
  return (
    <span
      style={{
        color: CATEGORY_LOOK[category].text,
        boxShadow: categoryGlow(category),
      }}
      className={`inline-flex items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)] px-2 py-0.5 text-[0.6875rem] font-semibold ${className ?? ""}`}
    >
      <CategoryBars category={category} />
      <span className="sr-only">Category: </span>
      {QUIZ_QUESTION_CATEGORY_LABELS[category]}
    </span>
  );
}
