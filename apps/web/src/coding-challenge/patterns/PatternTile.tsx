import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { PatternPicture } from "../shared/PatternPicture";
import { patternStateText, type MapPattern } from "./patternState";
import { Pips } from "./Pips";

export function PatternTile({
  pattern,
  solvesToFind,
  selected,
  onSelect,
}: {
  pattern: MapPattern;
  solvesToFind: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const part = !pattern.found && pattern.finds > 0;
  const locked = pattern.phaseLocked && !pattern.found;
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`relative isolate grid h-34 min-w-0 cursor-pointer grid-rows-[auto_auto_1fr] justify-items-center gap-2 rounded-2xl border-0 px-0.5 pt-3.5 pb-3 text-center transition-shadow motion-reduce:transition-none min-[621px]:h-37.5 min-[621px]:gap-2.5 min-[621px]:pt-5 min-[621px]:pb-4 min-[1400px]:h-[clamp(9.375rem,13.6vw,12.75rem)] ${FOCUS_RING} focus-visible:outline-offset-6! ${
        selected
          ? "shadow-[0_0_0_3px_var(--main-surface),0_0_0_6px_var(--accent)]"
          : "hover:shadow-[0_0_0_2px_var(--main-surface),0_0_0_4px_color-mix(in_srgb,var(--text)_30%,transparent)]"
      } ${
        pattern.found
          ? "bg-(--found) text-(--on-found)"
          : "bg-(--card-surface,var(--surface)) text-(--text)"
      }`}
    >
      {part ? (
        // Always covers the dots, never reaches the name.
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 -z-10 rounded-b-2xl bg-(--found)"
          style={{
            height: `calc(2rem + (45% - 2rem) * ${Math.min(1, pattern.finds / solvesToFind)})`,
          }}
        />
      ) : null}
      {locked ? (
        <Lock
          size={14}
          weight="fill"
          aria-hidden="true"
          className="absolute top-2 right-2 text-(--muted)"
        />
      ) : null}
      <PatternPicture
        picture={pattern.picture}
        number={pattern.number}
        className={`h-6 w-10.5 min-[621px]:h-8 min-[621px]:w-13.5 ${pattern.found ? "" : "text-(--text-secondary)"}`}
      />
      <b className="text-sm leading-tight font-bold text-balance wrap-anywhere">
        {pattern.name}
      </b>
      <Pips
        done={pattern.finds}
        of={solvesToFind}
        className={`self-end ${part ? "text-(--on-found)" : locked ? "text-(--muted)" : ""}`}
      />
      <span className="sr-only">{patternStateText(pattern, solvesToFind)}</span>
    </button>
  );
}
