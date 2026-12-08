import { useId, useState, type ReactNode } from "react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { IconTile } from "../../components/lesson-editor/IconTile";

function shortDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en", { day: "numeric", month: "short" });
}

/**
 * The one line under "Additional settings" while it is closed: version,
 * feedback, when it is open and whether it shuffles.
 */
export function additionalSettingsSummary(input: {
  versionLabel: string;
  feedbackLabel: string;
  availableFrom: string | null;
  availableUntil: string | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
}): string {
  const dates: string[] = [];
  if (input.availableFrom) dates.push(`from ${shortDate(input.availableFrom)}`);
  if (input.availableUntil)
    dates.push(`until ${shortDate(input.availableUntil)}`);
  return [
    input.versionLabel,
    input.feedbackLabel.toLowerCase(),
    dates.length ? dates.join(" ") : "any time",
    input.shuffleQuestions || input.shuffleOptions
      ? "shuffle on"
      : "shuffle off",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * A closed list of the less used quiz settings: an indigo tile, its name,
 * one line of what is set, and a chevron. Closed on every mount.
 */
export function AdditionalSettings({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="grid gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((was) => !was)}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[10px] bg-(--le-card) px-3 py-2 text-left transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
      >
        <IconTile colour="indigo" icon={GearSix} size="sm" />
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-[0.8125rem] font-semibold text-(--text)">
            Additional settings
          </span>
          <span className="truncate text-xs text-(--le-text-3)">{summary}</span>
        </span>
        <CaretDown
          size={14}
          weight="bold"
          aria-hidden="true"
          className={`shrink-0 text-(--le-text-3) transition-transform duration-200 motion-reduce:transition-none ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      <div
        id={bodyId}
        hidden={!open}
        className={open ? "lesson-editor-tab-in" : undefined}
      >
        {children}
      </div>
    </div>
  );
}
