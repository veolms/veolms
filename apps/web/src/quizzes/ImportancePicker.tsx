import { useRef, useState, type KeyboardEvent } from "react";
import { StarIcon as Star } from "@phosphor-icons/react/Star";

// Plain React and Tailwind only: this file is reached from the main chunk,
// so it must not import `motion`.

const STAR_VALUES = [1, 2, 3, 4, 5] as const;

const STAR_GUIDANCE =
  "How often this comes back in interviews and real work. Written answers usually rate higher than multiple choice.";

const FILLED_STAR = "text-amber-400";
const EMPTY_STAR = "text-(--muted) opacity-40";

function starName(value: number) {
  return `${value} star${value === 1 ? "" : "s"}`;
}

/**
 * Picks an importance from 1 to 5 stars, or none. Clicking the stars that
 * are already chosen clears them, and so does "Clear": null means the
 * question (or quiz) is not rated, which is not the same as one star.
 */
export function ImportancePicker({
  value,
  onChange,
  label,
  guidance = false,
}: {
  value: number | null;
  onChange(next: number | null): void;
  label: string;
  guidance?: boolean;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const shown = hovered ?? value ?? 0;
  // One tab stop for the group, on the chosen star (or the first).
  const tabStop = value ?? 1;

  const choose = (next: number) => {
    onChange(next);
    buttonsRef.current[next - 1]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, at: number) => {
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      next = at === 5 ? 1 : at + 1;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      next = at === 1 ? 5 : at - 1;
    } else if (event.key === "Home") {
      next = 1;
    } else if (event.key === "End") {
      next = 5;
    }
    if (next === null) return;
    event.preventDefault();
    choose(next);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="block text-xs font-semibold text-(--text-secondary)">
          {label}
        </span>
        <div
          role="radiogroup"
          aria-label={label}
          className="flex items-center gap-0.5"
          onMouseLeave={() => setHovered(null)}
        >
          {STAR_VALUES.map((star) => (
            <button
              key={star}
              ref={(node) => {
                buttonsRef.current[star - 1] = node;
              }}
              type="button"
              role="radio"
              aria-checked={value === star}
              aria-label={starName(star)}
              tabIndex={star === tabStop ? 0 : -1}
              onClick={() => onChange(value === star ? null : star)}
              onKeyDown={(event) => onKeyDown(event, star)}
              onMouseEnter={() => setHovered(star)}
              className="rounded-md p-1 cursor-pointer transition-transform duration-150 hover:scale-110 motion-reduce:transition-none motion-reduce:hover:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--accent)/40"
            >
              <Star
                size={18}
                weight={star <= shown ? "fill" : "regular"}
                className={star <= shown ? FILLED_STAR : EMPTY_STAR}
              />
            </button>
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
      {guidance ? (
        <p className="mt-1 text-[0.72rem] leading-relaxed text-(--muted)">
          {STAR_GUIDANCE}
        </p>
      ) : null}
    </div>
  );
}

/**
 * An importance as stars, read-only. Draws nothing for an unrated question
 * or quiz (null), not five empty stars.
 */
export function ImportanceStars({
  value,
  className,
}: {
  value: number | null | undefined;
  className?: string;
}) {
  if (value === null || value === undefined) return null;
  return (
    <span
      role="img"
      aria-label={`${value} of 5 stars`}
      className={`inline-flex items-center gap-px ${className ?? ""}`}
    >
      {STAR_VALUES.map((star) => (
        <Star
          key={star}
          size={13}
          weight={star <= value ? "fill" : "regular"}
          className={star <= value ? FILLED_STAR : EMPTY_STAR}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}
