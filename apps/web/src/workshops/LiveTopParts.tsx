import {
  WORKSHOP_SEARCH_MAX,
  type WorkshopTimelineResponse,
} from "@veolms/contracts";
import { ChalkboardTeacherIcon as ChalkboardTeacher } from "@phosphor-icons/react/ChalkboardTeacher";
import { BroadcastIcon as Broadcast } from "@phosphor-icons/react/Broadcast";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { XIcon as X } from "@phosphor-icons/react/X";

import { handleRovingTabKeyDown } from "../accessibility/rovingTabFocus";
import { filterControlClasses } from "../components/FilterBar";
import {
  MultiSelectFilter,
  type MultiSelectValue,
} from "../components/MultiSelectFilter";
import { StatBoxes } from "../components/StatBoxes";
import { usePageSearchShortcut } from "../hooks/usePageSearchShortcut";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { CountBadge } from "./LivePanelParts";
import { LIVE_SEARCH_INPUT_ID, type LiveKind } from "./LivePageParts";
import { LiveStatus, liveStateWord } from "./LiveStatus";
import type { LiveState } from "./liveTimes";

/** The staff Live page's own switch and search; learners have LivePageParts. */

const KINDS = [
  ["meetings", "Meetings", UsersThree, "text-[#3b82f6] dark:text-[#60a5fa]"],
  [
    "workshops",
    "Workshops",
    ChalkboardTeacher,
    "text-[#ea7317] dark:text-[#fb923c]",
  ],
] as const;

type Counts = WorkshopTimelineResponse["counts"];

const aheadOf = ({ live, soon, upcoming, draft }: Counts["meeting"]) =>
  live + soon + upcoming + draft;

/** The numbers under the heading, over both kinds. */
export function LiveBoxes({ counts }: { counts: Counts | undefined }) {
  const next = (kind: keyof Counts) =>
    counts && counts[kind].soon + counts[kind].upcoming;
  return (
    <StatBoxes
      stats={[
        {
          label: "Live now",
          value: counts && counts.meeting.live + counts.workshop.live,
          icon: Broadcast,
          weight: "regular",
          color: "#22c55e",
        },
        {
          label: "Next meetings",
          value: next("meeting"),
          icon: UsersThree,
          color: "#60a5fa",
        },
        {
          label: "Next workshops",
          value: next("workshop"),
          icon: ChalkboardTeacher,
          color: "#fb923c",
        },
        {
          label: "Drafts",
          value: counts && counts.meeting.draft + counts.workshop.draft,
          icon: CircleHalf,
          color: "#f5b83d",
        },
      ]}
    />
  );
}

const NO_STATUS: MultiSelectValue = { selected: [], mode: "include" };

export function LiveStatusFilter({
  states,
  counts,
  value,
  compact,
  onChange,
}: {
  states: readonly LiveState[];
  /** How many of this kind stand where. */
  counts: Counts["meeting"] | undefined;
  value: MultiSelectValue;
  /** Only its icon, with how many are ticked. */
  compact: boolean;
  onChange: (value: MultiSelectValue) => void;
}) {
  const { selected, mode } = value;
  const chosen =
    selected.length === 1
      ? liveStateWord(selected[0] as LiveState)
      : `${selected.length} statuses`;
  return (
    <MultiSelectFilter
      name="Status"
      buttonLabel={
        selected.length === 0
          ? "Status"
          : `${mode === "exclude" ? "Except " : ""}${chosen}`
      }
      buttonLeading={
        <>
          <CircleHalf
            size={17}
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
          {compact ? <CountBadge count={selected.length} /> : null}
        </>
      }
      noun="statuses"
      groups={[
        {
          id: "status",
          options: states.map((state) => ({
            id: state,
            label: `${liveStateWord(state)}${counts ? ` (${counts[state]})` : ""}`,
            leading: <LiveStatus state={state} iconOnly />,
          })),
        },
      ]}
      value={value}
      defaultValue={NO_STATUS}
      onChange={onChange}
      triggerClassName={`not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]! not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]! ${
        compact
          ? "relative w-11! min-w-0! shrink-0 justify-center! gap-0! px-0! [&>span]:sr-only [&>svg:not(:first-child)]:hidden"
          : "w-43.5 shrink-0 text-sm! font-medium! [&>svg:last-child]:hidden"
      }`}
    />
  );
}

export function LiveKindSwitch({
  value,
  counts,
  compact,
  onChange,
}: {
  value: LiveKind;
  /** How many of each are still ahead. */
  counts: Counts | undefined;
  compact: boolean;
  onChange: (kind: LiveKind) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Meetings or workshops"
      className={`flex h-12 shrink-0 gap-1 rounded-xl bg-[color-mix(in_srgb,var(--canvas)_80%,var(--surface))] p-1 ring-1 ring-[color-mix(in_srgb,var(--text)_9%,transparent)] ring-inset ${compact ? "w-full" : ""}`}
    >
      {KINDS.map(([kind, label, KindIcon, tone]) => {
        const active = kind === value;
        return (
          <button
            key={kind}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={handleRovingTabKeyDown}
            onClick={() => onChange(kind)}
            className={`flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[9px] border-0 px-3.75 text-[0.90625rem]! font-semibold! whitespace-nowrap focus-visible:outline-2 focus-visible:outline-(--accent) max-[350px]:gap-1.5 max-[350px]:px-1.5 max-[350px]:text-[0.84375rem]! ${compact ? "flex-1" : ""} ${
              active
                ? "bg-(--surface-strong) text-(--text)"
                : "bg-transparent text-(--muted) hover:text-(--text)"
            }`}
          >
            <KindIcon
              size={18}
              weight={active ? "fill" : "regular"}
              aria-hidden="true"
              className={active ? tone : ""}
            />
            {label}
            <span className="min-w-5 rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)] px-1.5 text-center text-xs/5 font-bold tabular-nums">
              {counts
                ? aheadOf(counts[kind === "meetings" ? "meeting" : "workshop"])
                : "–"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LiveSearchBox({
  value,
  label,
  compact,
  found,
  onChange,
  onClear,
}: {
  value: string;
  label: string;
  compact: boolean;
  /** How many match, while something is searched or chosen. */
  found: number | undefined;
  onChange: (value: string) => void;
  /** Clears the search and the status. */
  onClear: () => void;
}) {
  usePageSearchShortcut(LIVE_SEARCH_INPUT_ID);
  return (
    <label
      className={`${filterControlClasses} min-w-0 gap-2.5 ${compact ? "flex-1" : "@container w-72 shrink"}`}
    >
      <MagnifyingGlass
        size={17}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      <input
        id={LIVE_SEARCH_INPUT_ID}
        type="search"
        maxLength={WORKSHOP_SEARCH_MAX}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search"
        aria-label={label}
        aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
        data-search-shortcut-target=""
        className="native-search-clear-hidden h-10 min-w-0 flex-1 border-0 bg-transparent p-0 text-base! text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm!"
      />
      {found === undefined ? null : (
        <span
          role="status"
          className="shrink-0 text-xs whitespace-nowrap text-(--muted)"
        >
          {found.toLocaleString("en-IN")}
          <span className={compact ? "sr-only" : ""}> found</span>
        </span>
      )}
      {value || found !== undefined ? (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear search and status"
          title="Clear search and status"
          className="relative tap-area -mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-(--muted) hover:bg-(--hover) hover:text-(--text)"
        >
          <X size={14} weight="bold" aria-hidden="true" />
        </button>
      ) : compact ? null : (
        <SearchShortcutHint className="@max-[15rem]:hidden" />
      )}
    </label>
  );
}
