import { ArrowsDownUpIcon as ArrowsDownUp } from "@phosphor-icons/react/ArrowsDownUp";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { FunnelIcon as Funnel } from "@phosphor-icons/react/Funnel";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { Icon } from "@phosphor-icons/react";
import type {
  SupportTeamMember,
  SupportTicketKind,
} from "@veolms/contracts/support";
import { useId, useMemo, useState, type ReactNode } from "react";

import { CheckboxIndicator } from "../../components/Checkbox";
import {
  FilterDropdown,
  filterTriggerClasses,
} from "../../components/FilterDropdown";
import {
  MultiSelectFilter,
  type MultiSelectGroup,
  type MultiSelectOption,
  type MultiSelectValue,
} from "../../components/MultiSelectFilter";
import { useStaffSupportStats } from "../../services/support";
import { useAuthStore } from "../../store/auth.store";
import {
  FEEDBACK_CATEGORY_ORDER,
  FEEDBACK_STATUS_ORDER,
  PROBLEM_CATEGORY_ORDER,
  PROBLEM_STATUS_ORDER,
  RatingFace,
  SUPPORT_CATEGORIES,
  SUPPORT_RATINGS,
  SUPPORT_STATUSES,
} from "../supportCatalog";
import { AssigneeAvatar, StatusIcon } from "./supportQueueCatalog";
import {
  defaultFilters,
  sameChoice,
  type SupportListFilters,
} from "./useSupportFilters";
import { CategoryIcon } from "./useTicketFieldOptions";

type ChoiceField = Exclude<keyof SupportListFilters, "sort">;

interface ChoiceFilter {
  field: ChoiceField;
  name: string;
  /** What the button says with nothing ticked, and the helper text's noun. */
  plural: string;
  icon: Icon;
  options: MultiSelectOption[];
}

const SORTS = [
  ["newest", "Newest first", "Newest"],
  ["oldest", "Oldest first", "Oldest"],
] as const;

function useChoiceFilters(
  kind: SupportTicketKind,
  members: readonly SupportTeamMember[] | undefined,
): ChoiceFilter[] {
  const viewerId = useAuthStore((state) => state.user?.id);
  return useMemo(() => {
    const problem = kind === "problem";
    const viewer = members?.find((member) => member.id === viewerId) ?? null;
    const statusFilter: ChoiceFilter = {
      field: "status",
      name: "Status",
      plural: "Status",
      icon: CircleHalf,
      options: (problem ? PROBLEM_STATUS_ORDER : FEEDBACK_STATUS_ORDER).map(
        (id) => ({
          id,
          label: SUPPORT_STATUSES[id].staffLabel,
          leading: <StatusIcon status={id} size={17} />,
        }),
      ),
    };
    const assigneeFilter: ChoiceFilter = {
      field: "assignee",
      name: "Assignee",
      plural: "Assignees",
      icon: Users,
      options: [
        {
          id: "me",
          label: "Assigned to me",
          leading: <AssigneeAvatar person={viewer} size={22} />,
        },
        {
          id: "none",
          label: "Not assigned",
          leading: <AssigneeAvatar person={null} size={22} />,
        },
        ...(members ?? [])
          .filter((member) => member.id !== viewerId)
          .map((member) => ({
            id: member.id,
            label: member.name,
            leading: <AssigneeAvatar person={member} size={22} />,
          })),
      ],
    };
    const categoryFilter: ChoiceFilter = {
      field: "category",
      name: problem ? "Category" : "Type",
      plural: problem ? "Categories" : "Types",
      icon: Tag,
      options: (problem ? PROBLEM_CATEGORY_ORDER : FEEDBACK_CATEGORY_ORDER).map(
        (id) => ({
          id,
          label: SUPPORT_CATEGORIES[id].label,
          leading: <CategoryIcon category={id} />,
        }),
      ),
    };
    if (problem) return [statusFilter, assigneeFilter, categoryFilter];
    const ratingFilter: ChoiceFilter = {
      field: "rating",
      name: "Rating",
      plural: "Ratings",
      icon: Smiley,
      options: [...SUPPORT_RATINGS].reverse().map((rating) => ({
        id: String(rating.value),
        label: rating.label,
        leading: (
          <span className="shrink-0" style={{ color: rating.color }}>
            <RatingFace rating={rating.value} size={18} />
          </span>
        ),
      })),
    };
    return [statusFilter, assigneeFilter, categoryFilter, ratingFilter];
  }, [kind, members, viewerId]);
}

/** "Status", "Active", "Resolved", "2 categories", "Except Payment". */
function choiceLabel(
  filter: ChoiceFilter,
  value: MultiSelectValue,
  usual: MultiSelectValue,
): string {
  if (value.selected.length === 0) return filter.plural;
  if (
    filter.field === "status" &&
    usual.selected.length &&
    sameChoice(value, usual)
  )
    return "Active";
  const chosen =
    value.selected.length === 1
      ? (filter.options.find(({ id }) => id === value.selected[0])?.label ??
        "1 chosen")
      : `${value.selected.length} ${filter.field === "status" ? "statuses" : filter.plural.toLowerCase()}`;
  return value.mode === "exclude" ? `Except ${chosen}` : chosen;
}

interface FiltersProps {
  kind: SupportTicketKind;
  members: readonly SupportTeamMember[] | undefined;
  filters: SupportListFilters;
  onChange: (filters: SupportListFilters) => void;
}

/** The search box's own surface and outline (`filterControlClasses`). */
const surfaceClasses =
  "not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]!";
const outlineClasses =
  "not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]!";
/** Of equal width, whatever the words in it: nothing moves on a choice. */
const buttonClasses =
  "w-full px-3! [&>span]:flex-1 [&>span]:text-left @max-[860px]/support:gap-1.75! @max-[860px]/support:px-2.5! @max-[720px]/support:px-2! @max-[860px]/support:[&>svg:last-child]:hidden";
const inUseClasses = "border-[color-mix(in_srgb,var(--text)_50%,transparent)]!";
/** On a phone each filter is a line of the window: its name, its choice, ›. */
const lineClasses =
  "h-14! w-full rounded-none! border-0! border-b! border-[color-mix(in_srgb,var(--text)_8%,transparent)]! bg-transparent! px-4! hover:bg-(--hover)! focus-visible:-outline-offset-2! [&>span:last-of-type]:ml-auto [&>span:last-of-type]:font-medium [&>span:last-of-type]:text-(--muted) [&>svg:last-child]:ml-0! [&>svg:last-child]:-rotate-90 last:border-b-0!";

function FilterControls({
  kind,
  members,
  filters,
  onChange,
  asLines = false,
}: FiltersProps & { asLines?: boolean }) {
  const choices = useChoiceFilters(kind, members);
  const usual = defaultFilters(kind);
  const look = (inUse: boolean) =>
    asLines
      ? lineClasses
      : `${buttonClasses} ${surfaceClasses} ${inUse ? inUseClasses : outlineClasses}`;
  const leading = (FilterIcon: Icon, name: string) => (
    <>
      <FilterIcon
        size={17}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      {asLines ? <span className="shrink-0">{name}</span> : null}
    </>
  );
  return (
    <>
      {choices.map((choice) => {
        const value = filters[choice.field];
        const label = choiceLabel(choice, value, usual[choice.field]);
        const groups: MultiSelectGroup[] = [
          { id: choice.field, options: choice.options },
        ];
        const filter = (
          <MultiSelectFilter
            key={choice.field}
            name={choice.name}
            buttonLabel={asLines && value.selected.length === 0 ? "" : label}
            buttonLeading={leading(choice.icon, choice.plural)}
            noun={
              choice.field === "status"
                ? "statuses"
                : choice.plural.toLowerCase()
            }
            groups={groups}
            value={value}
            defaultValue={usual[choice.field]}
            onChange={(next) => onChange({ ...filters, [choice.field]: next })}
            searchPlaceholder={
              choice.options.length > 9
                ? `Find ${choice.plural.toLowerCase()}`
                : undefined
            }
            triggerClassName={look(!sameChoice(value, usual[choice.field]))}
          />
        );
        // A long choice ends in dots: pointing at it shows the whole.
        return asLines ? (
          filter
        ) : (
          <div key={choice.field} title={label}>
            {filter}
          </div>
        );
      })}
      <SortFilter
        value={filters.sort}
        onChange={(sort) => onChange({ ...filters, sort })}
        leading={leading(ArrowsDownUp, "Order")}
        triggerClassName={look(filters.sort !== usual.sort)}
      />
    </>
  );
}

function SortFilter({
  value,
  onChange,
  leading,
  triggerClassName,
}: {
  value: SupportListFilters["sort"];
  onChange: (sort: SupportListFilters["sort"]) => void;
  leading: React.ReactNode;
  triggerClassName: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const id = useId();
  // It counts when the menu closes, as in the other filters.
  const openChange = (next: boolean) => {
    if (next) setDraft(value);
    else if (draft !== value) onChange(draft);
    setOpen(next);
  };
  const [, label, short] = SORTS.find(([sort]) => sort === value)!;
  return (
    <FilterDropdown
      open={open}
      onOpenChange={openChange}
      label={`Sort by: ${label}`}
      align="end"
      triggerClassName={triggerClassName}
      contentClassName="w-81.5"
      trigger={
        <>
          {leading}
          <span className="truncate">
            <span className="@max-[860px]/support:hidden">{label}</span>
            <span className="hidden @max-[860px]/support:inline">{short}</span>
          </span>
        </>
      }
    >
      <p className="m-0 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3 text-xs/5 text-(--muted)">
        Choose the order
      </p>
      <div role="radiogroup" aria-label="Sort by" className="py-1">
        {SORTS.map(([sort, name]) => (
          <label
            key={sort}
            className="relative flex min-h-11 cursor-pointer items-center gap-3 px-4 py-1.5 transition-colors hover:bg-(--hover) has-focus-visible:bg-(--hover)"
          >
            <input
              type="radio"
              name={id}
              checked={draft === sort}
              onChange={() => setDraft(sort)}
              className="sr-only"
            />
            <CheckboxIndicator checked={draft === sort} />
            <span className="text-sm font-medium text-(--text)">{name}</span>
          </label>
        ))}
      </div>
      <MenuFoot
        onReset={() => setDraft("newest")}
        onDone={() => openChange(false)}
      />
    </FilterDropdown>
  );
}

function MenuFoot({
  children,
  onReset,
  onDone,
}: {
  children?: ReactNode;
  onReset: () => void;
  onDone: () => void;
}) {
  return (
    <div className="flex items-center gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3">
      <span className="mr-auto text-xs text-(--muted)" role="status">
        {children}
      </span>
      <button
        type="button"
        onClick={onReset}
        className="h-10 rounded-lg px-3 text-sm font-semibold text-(--accent-ink,var(--accent)) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        Reset
      </button>
      <button
        type="button"
        onClick={onDone}
        className="h-10 rounded-lg bg-(--accent) px-4 text-sm font-bold text-(--on-accent) hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
      >
        Done
      </button>
    </div>
  );
}

/** One filter button and, in its window, all the filters as lines. */
function FilterWindow({
  inUse,
  total,
  ...props
}: FiltersProps & { inUse: number; total: number | undefined }) {
  const [open, setOpen] = useState(false);
  const count = props.kind === "problem" ? 4 : 5;
  const { data: stats, isError } = useStaffSupportStats(open);
  const all =
    props.kind === "feedback"
      ? stats?.feedback.total
      : stats &&
        PROBLEM_STATUS_ORDER.reduce(
          (sum, status) =>
            sum + stats.problems[status as keyof typeof stats.problems],
          0,
        );
  const named = (amount: number) =>
    props.kind === "feedback"
      ? `${amount} feedback`
      : `${amount} ${amount === 1 ? "report" : "reports"}`;
  return (
    <FilterDropdown
      open={open}
      onOpenChange={setOpen}
      label={inUse > 0 ? `Filters, ${inUse} in use` : "Filters"}
      align="end"
      hideCaret
      triggerClassName={`${surfaceClasses} ${outlineClasses} relative w-11 shrink-0 justify-center px-0!`}
      contentClassName="w-81.5"
      trigger={
        <>
          <Funnel size={19} aria-hidden="true" />
          {inUse > 0 ? (
            <span
              aria-hidden="true"
              className="absolute top-2 right-2 size-2.25 rounded-full bg-(--text)"
            />
          ) : null}
        </>
      }
    >
      <p className="m-0 px-4 py-3 text-xs/5 text-(--muted)">
        {total === undefined || (all === undefined && !isError)
          ? "Loading…"
          : all === undefined
            ? `${total} found`
            : total === all
              ? named(all)
              : `Showing ${total} of ${named(all)}`}
      </p>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
        <FilterControls {...props} asLines />
      </div>
      <MenuFoot
        onReset={() => props.onChange(defaultFilters(props.kind))}
        onDone={() => setOpen(false)}
      >
        {inUse} of {count} in use
      </MenuFoot>
    </FilterDropdown>
  );
}

/**
 * The filters above the list: on the right, with how many match and "Clear
 * filters" on the left in a kept place. In a narrow list one button beside the
 * search opens them all.
 */
export function SupportFiltersBar({
  narrow,
  inUse,
  narrowed,
  total,
  onClear,
  ...props
}: FiltersProps & {
  /** The list is as narrow as on a phone. */
  narrow: boolean;
  inUse: number;
  /** A filter or the search is in use. */
  narrowed: boolean;
  total: number | undefined;
  onClear: () => void;
}) {
  if (narrow) return <FilterWindow {...props} inUse={inUse} total={total} />;
  const noun =
    props.kind === "feedback" ? "found" : total === 1 ? "report" : "reports";
  return (
    <div data-filter-bar="" className="flex items-start gap-3">
      <div className="flex min-h-11 w-68 shrink-0 items-center gap-3 text-[0.8125rem] whitespace-nowrap text-(--muted) @max-[1080px]/support:w-11">
        <span role="status" className="@max-[1080px]/support:sr-only">
          {narrowed && total !== undefined ? `${total} ${noun}` : ""}
        </span>
        {narrowed ? (
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear filters"
            title="Clear filters"
            className="inline-flex min-h-11 items-center justify-center rounded-xl font-semibold text-(--text) underline decoration-(--muted) underline-offset-3 hover:decoration-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) @max-[1080px]/support:w-11 @max-[1080px]/support:hover:bg-(--hover)"
          >
            <span className="@max-[1080px]/support:hidden">Clear filters</span>
            <X
              size={16}
              weight="bold"
              aria-hidden="true"
              className="hidden @max-[1080px]/support:block"
            />
          </button>
        ) : null}
      </div>
      <div className="grid min-w-0 flex-1 auto-cols-[minmax(0,12.5rem)] grid-flow-col justify-end gap-2.5">
        <FilterControls {...props} />
      </div>
    </div>
  );
}
