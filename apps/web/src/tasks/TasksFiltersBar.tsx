import { ArrowsDownUpIcon as ArrowsDownUp } from "@phosphor-icons/react/ArrowsDownUp";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { PauseCircleIcon as PauseCircle } from "@phosphor-icons/react/PauseCircle";
import { ShareFatIcon as ShareFat } from "@phosphor-icons/react/ShareFat";
import { UserIcon as User } from "@phosphor-icons/react/User";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { TaskPerson, TaskScope } from "@veolms/contracts";
import { useState, type Ref, type ComponentType } from "react";

import { FilterBar, filterControlClasses } from "../components/FilterBar";
import { FilterWindow, filterLineClasses } from "../components/FilterWindow";
import {
  MultiSelectFilter,
  type MultiSelectValue,
} from "../components/MultiSelectFilter";
import { useTaskStats } from "../services/tasks";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { StudentChoiceFilter } from "../students/StudentChoiceFilter";
import {
  TASK_OVERDUE_TONE,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_STUCK_TONE,
  PriorityBars,
  TaskPriorityIcon,
  TaskStatusIcon,
} from "./taskCatalog";
import { PersonFace } from "./taskFields";
import {
  DEFAULT_PRIORITY,
  DEFAULT_STATUS,
  PRIORITY_CHOICES,
  STATUS_CHOICES,
  TASK_SORTS,
  type TasksFilter,
} from "./useTasksFilter";

/** A fixed width each, so nothing moves when a choice changes; search takes the rest. */
const rowButton =
  "w-30 @min-[56rem]/tasks-bar:w-39.5 min-w-0 text-sm! font-medium! not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]! not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]! [&>svg:last-child]:hidden";

const lead = (
  FilterIcon: ComponentType<{ size?: number; className?: string }>,
  name?: string,
) => (
  <>
    <FilterIcon
      size={17}
      aria-hidden="true"
      className="shrink-0 text-(--muted)"
    />
    {name ? <span className="shrink-0 font-semibold">{name}</span> : null}
  </>
);

const statusLabel = (status: (typeof STATUS_CHOICES)[number]) =>
  status === "overdue"
    ? "Overdue"
    : status === "stuck"
      ? "Stuck"
      : TASK_STATUSES[status].label;

const statusGroups = [
  {
    id: "status",
    options: STATUS_CHOICES.map((status) => ({
      id: status,
      label: statusLabel(status),
      leading:
        status === "overdue" ? (
          <Clock size={17} weight="fill" className={TASK_OVERDUE_TONE} />
        ) : status === "stuck" ? (
          <PauseCircle size={17} weight="fill" className={TASK_STUCK_TONE} />
        ) : (
          <TaskStatusIcon status={status} size={17} />
        ),
    })),
  },
];
const priorityGroups = [
  {
    id: "priority",
    options: PRIORITY_CHOICES.map((priority) => ({
      id: priority,
      label: TASK_PRIORITIES[priority].label,
      leading: <TaskPriorityIcon priority={priority} />,
    })),
  },
];
const sortOptions = TASK_SORTS.map(([id, label]) => ({ id, label }));

/** What the button says for what is ticked. */
function chosenText(
  value: MultiSelectValue,
  label: (id: string) => string,
  noun: string,
) {
  const { selected, mode } = value;
  if (selected.length === 0) return "";
  const text =
    selected.length === 1 ? label(selected[0]!) : `${selected.length} ${noun}`;
  return mode === "exclude" ? `Except ${text}` : text;
}

interface ControlProps {
  filter: TasksFilter;
  canSeeTeam: boolean;
  team: readonly TaskPerson[];
  viewerId: string | undefined;
  /** The team's names are wanted: the filter is being reached for. */
  onTeamWanted: () => void;
}

/** My tasks, Given by me, the team, or one of the team; with their open tasks. */
function WhoseFilter({
  filter,
  canSeeTeam,
  team,
  viewerId,
  onTeamWanted,
  triggerClassName,
  asLines,
}: ControlProps & { triggerClassName: string; asLines: boolean }) {
  const [wanted, setWanted] = useState(false);
  const mine = useTaskStats("mine", filter.roomId, wanted);
  const given = useTaskStats("given", filter.roomId, wanted);
  // Not among the names to choose from: the list is still loading or stops
  // before them (200), or they left the team with tasks still open.
  const unlisted =
    filter.assignee &&
    filter.assignee !== "none" &&
    !team.some((person) => person.id === filter.assignee)
      ? filter.assignee
      : undefined;
  const everyone = useTaskStats(
    "team",
    filter.roomId,
    canSeeTeam && (wanted || Boolean(unlisted)),
  );
  const others = (everyone.data?.people ?? []).flatMap(({ person }) =>
    person && !team.some((known) => known.id === person.id) ? [person] : [],
  );
  if (unlisted && !others.some((person) => person.id === unlisted))
    others.push({ id: unlisted, name: "One person", avatarUrl: null });
  const names = [...team, ...others];
  const open = (counts?: { todo: number; doing: number; review: number }) =>
    counts ? counts.todo + counts.doing + counts.review : undefined;
  const openOf = new Map(
    everyone.data?.people?.map((row) => [row.person?.id, open(row)]),
  );

  const options = [
    {
      id: "mine",
      label: "My tasks",
      leading: <User size={19} />,
      trailing: open(mine.data),
    },
    {
      id: "given",
      label: "Given by me",
      leading: <ShareFat size={19} />,
      trailing: open(given.data),
    },
    ...(canSeeTeam
      ? [
          {
            id: "team",
            label: "Team",
            leading: <UsersThree size={19} />,
            trailing: open(everyone.data),
          },
          ...names
            .filter((person) => person.id !== viewerId)
            .map((person) => ({
              id: person.id,
              label: person.name,
              leading: <PersonFace person={person} size={22} />,
              // With a chat filter the answer has no numbers per person.
              trailing: everyone.data?.people
                ? (openOf.get(person.id) ?? 0)
                : undefined,
            })),
          {
            id: "none",
            label: "Nobody has it",
            leading: <PersonFace person={null} size={22} />,
            trailing: everyone.data?.nobody,
          },
        ]
      : []),
  ];
  const value = filter.assignee ?? filter.view;
  const text =
    value === "none"
      ? "Nobody has it"
      : (names.find((person) => person.id === value)?.name ??
        (filter.view === "given"
          ? "Given by me"
          : filter.view === "team"
            ? "Team"
            : "My tasks"));
  const want = () => {
    setWanted(true);
    onTeamWanted();
  };
  return (
    <span
      className="contents"
      onPointerEnter={want}
      onPointerDownCapture={want}
      onFocus={want}
    >
      <StudentChoiceFilter
        name="Whose tasks"
        note="Whose tasks"
        closeOnPick
        buttonText={text}
        buttonLeading={lead(User, asLines ? "Tasks of" : undefined)}
        options={options}
        value={value}
        defaultValue="mine"
        onChange={(next) =>
          next === "mine" || next === "given" || next === "team"
            ? filter.setWhose(next as TaskScope)
            : filter.setWhose("team", next)
        }
        triggerClassName={triggerClassName}
      />
    </span>
  );
}

function TaskFilterControls(props: ControlProps & { asLines?: boolean }) {
  const { filter, asLines = false } = props;
  const triggerClassName = asLines ? filterLineClasses : rowButton;
  const statusText = filter.statusInUse
    ? chosenText(
        filter.status,
        (id) => statusLabel(id as (typeof STATUS_CHOICES)[number]),
        "statuses",
      ) || "Any status"
    : "";
  const priorityText = chosenText(
    filter.priority,
    (id) => TASK_PRIORITIES[id as (typeof PRIORITY_CHOICES)[number]].label,
    "priorities",
  );
  const sortName = TASK_SORTS.find(([id]) => id === filter.sort)![1];
  return (
    <>
      <WhoseFilter
        {...props}
        asLines={asLines}
        triggerClassName={triggerClassName}
      />
      <MultiSelectFilter
        name="Status"
        buttonLabel={statusText || (asLines ? "" : "Status")}
        buttonLeading={lead(CircleHalf, asLines ? "Status" : undefined)}
        noun="statuses"
        groups={statusGroups}
        value={filter.status}
        defaultValue={DEFAULT_STATUS}
        onChange={filter.setStatus}
        triggerClassName={triggerClassName}
      />
      <MultiSelectFilter
        name="Priorities"
        buttonLabel={priorityText || (asLines ? "" : "Priorities")}
        buttonLeading={lead(PriorityBars, asLines ? "Priorities" : undefined)}
        noun="priorities"
        groups={priorityGroups}
        value={filter.priority}
        defaultValue={DEFAULT_PRIORITY}
        onChange={filter.setPriority}
        triggerClassName={triggerClassName}
      />
      <StudentChoiceFilter
        name="Order"
        note="Choose the order"
        buttonText={sortName}
        buttonLeading={lead(ArrowsDownUp, asLines ? "Order" : undefined)}
        options={sortOptions}
        value={filter.sort}
        defaultValue="newest"
        onChange={filter.setSort}
        triggerClassName={
          asLines ? triggerClassName : `${triggerClassName} w-39.5!`
        }
      />
    </>
  );
}

export function TasksFiltersBar({
  ref,
  compact,
  total,
  ...controls
}: ControlProps & {
  ref: Ref<HTMLDivElement>;
  /** One filter button beside the search, as on a phone. */
  compact: boolean;
  /** How many tasks match. */
  total: number | undefined;
}) {
  const { filter } = controls;
  return (
    <FilterBar ref={ref} className="@container/tasks-bar mb-4">
      <div className="flex items-center gap-2.5">
        <label
          className={`${filterControlClasses} @container/search min-w-0 flex-1 basis-0 cursor-text gap-2.5`}
        >
          <MagnifyingGlass
            size={17}
            className="shrink-0 text-(--muted)"
            aria-hidden="true"
          />
          <input
            id="tasks-search-input"
            type="search"
            role="searchbox"
            value={filter.searchBox.text}
            maxLength={200}
            onChange={(event) => filter.searchBox.type(event.target.value)}
            placeholder="Search tasks"
            aria-label="Search tasks"
            aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
            data-search-shortcut-target
            className="w-full min-w-0 appearance-none border-0 bg-transparent p-0 text-base! text-ellipsis text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm! [&::-webkit-search-cancel-button]:hidden"
          />
          {filter.narrowed && total !== undefined ? (
            <>
              <span
                role="status"
                className="sr-only shrink-0 text-xs whitespace-nowrap text-(--muted) @min-[15rem]/search:not-sr-only"
              >
                {total} found
              </span>
              <button
                type="button"
                onClick={filter.clear}
                aria-label="Clear search and filters"
                title="Clear search and filters"
                className="relative shrink-0 cursor-pointer text-(--muted) after:absolute after:-inset-3 hover:text-(--text)"
              >
                <X size={14} />
              </button>
            </>
          ) : compact || filter.searchBox.text ? null : (
            <span className="hidden @min-[13.5rem]/search:contents">
              <SearchShortcutHint />
            </span>
          )}
        </label>
        {compact ? (
          <FilterWindow
            inUse={filter.inUse}
            of={4}
            showing={
              total === undefined
                ? null
                : `Showing ${total} ${total === 1 ? "task" : "tasks"}`
            }
            onReset={filter.reset}
          >
            <TaskFilterControls {...controls} asLines />
          </FilterWindow>
        ) : (
          <div className="flex min-w-0 gap-2.5">
            <TaskFilterControls {...controls} />
          </div>
        )}
      </div>
    </FilterBar>
  );
}
