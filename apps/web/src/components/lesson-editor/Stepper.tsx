import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import "./lesson-editor.css";

const STEP_BUTTON =
  "inline-grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-(--le-text-2) transition-colors duration-150 motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-disabled:hover:bg-transparent aria-disabled:hover:text-(--le-text-2)";

/**
 * A small whole number with a minus and a plus beside it: the field is
 * named by `label`, and every value (typed or stepped) is kept between
 * `min` and `max`. At a limit its button says so (`aria-disabled`) and
 * does nothing, but stays focusable, so keyboard focus is not dropped.
 */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const clamp = (next: number) =>
    Math.min(max, Math.max(min, Math.round(next)));
  return (
    <span className="inline-flex items-center gap-0.5">
      <button
        type="button"
        aria-label={`${label}: one less`}
        title="One less"
        aria-disabled={value <= min || undefined}
        onClick={() => {
          if (value > min) onChange(clamp(value - 1));
        }}
        className={STEP_BUTTON}
      >
        <Minus size={14} weight="bold" aria-hidden="true" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(clamp(Number(event.target.value) || 0))}
        className="le-field h-8 w-12 rounded-lg px-1 text-center text-base! text-(--text) tabular-nums outline-none [appearance:textfield] sm:text-[0.8125rem]! [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <button
        type="button"
        aria-label={`${label}: one more`}
        title="One more"
        aria-disabled={value >= max || undefined}
        onClick={() => {
          if (value < max) onChange(clamp(value + 1));
        }}
        className={STEP_BUTTON}
      >
        <Plus size={14} weight="bold" aria-hidden="true" />
      </button>
    </span>
  );
}
