import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import {
  QUIZ_QUESTION_CATEGORY_LABELS,
  quizQuestionCategorySchema,
  type QuizQuestionCategory,
} from "@veolms/contracts";

// Plain React and Tailwind only: this file is reached from the main chunk,
// so it must not import `motion`.

/** The categories in the order they are offered and reviewed. */
export const QUESTION_CATEGORIES = quizQuestionCategorySchema.options;

const CATEGORY_GUIDANCE =
  "Category: how much the course builds on this. Must know, Important, or Extra practice.";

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
 * Picks a question's category, or none. A radio group, so the arrow keys
 * move between the three; "Clear" takes the category away (null), which is
 * not the same as any of them.
 */
export function CategoryPicker({
  value,
  onChange,
  name,
}: {
  value: QuizQuestionCategory | null;
  onChange(next: QuizQuestionCategory | null): void;
  /** Tells this question's radios apart from another question's. */
  name: string;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          id={`${name}-label`}
          className="block text-xs font-semibold text-(--text-secondary)"
        >
          Category
        </span>
        <div
          role="radiogroup"
          aria-labelledby={`${name}-label`}
          className="flex flex-wrap items-center gap-1.5"
        >
          {QUESTION_CATEGORIES.map((category) => (
            <label
              key={category}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-(--card-surface-raised,var(--surface-strong)) px-2.5 text-xs font-semibold text-(--text-secondary) ring-1 ring-[color-mix(in_srgb,var(--text)_9%,transparent)] transition-colors ring-inset hover:bg-(--card-surface-hover,var(--hover)) hover:text-(--text) has-checked:bg-[color-mix(in_srgb,var(--accent)_13%,var(--card-surface,var(--surface)))] has-checked:text-(--text) has-checked:ring-2 has-checked:ring-(--accent) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent)"
            >
              <input
                type="radio"
                name={name}
                value={category}
                checked={value === category}
                onChange={() => onChange(category)}
                className="sr-only"
              />
              {/* The chosen one carries a tick, so the choice does not rest
                  on the ring and tint alone. */}
              {value === category ? (
                <Check size={12} weight="bold" aria-hidden="true" />
              ) : null}
              {QUIZ_QUESTION_CATEGORY_LABELS[category]}
            </label>
          ))}
        </div>
        {value !== null ? (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-xs font-semibold text-(--muted) hover:text-(--text) hover:underline cursor-pointer"
          >
            Clear
          </button>
        ) : null}
      </div>
      <p className="mt-1 text-[0.72rem] leading-relaxed text-(--muted)">
        {CATEGORY_GUIDANCE}
      </p>
    </div>
  );
}

/**
 * A question's category as a small text chip. Draws nothing for a question
 * without one. The words carry the meaning, not the colour.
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
      className={`inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)] px-2 py-0.5 text-[0.6875rem] font-semibold text-(--text-secondary) ${className ?? ""}`}
    >
      <span className="sr-only">Category: </span>
      {QUIZ_QUESTION_CATEGORY_LABELS[category]}
    </span>
  );
}
