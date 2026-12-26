import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { ShieldWarningIcon as ShieldWarning } from "@phosphor-icons/react/ShieldWarning";
import { TrayIcon as Tray } from "@phosphor-icons/react/Tray";
import type { TaskPriority } from "@veolms/contracts";
import { useEffect, useMemo, useRef } from "react";
import { Link, useParams } from "react-router";
import { useItemNavigate } from "../navigation/useItemNavigate";

import { fullId, isUuid, shortId } from "../components/addressIds";
import { Button } from "../components/Button";
import { ElevatedCard } from "../components/ElevatedCard";
import { FilterChips } from "../components/FilterChips";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { PageHeading } from "../components/PageHeading";
import {
  ADDRESS_KEYS,
  useAddressFilters,
  useSearchBox,
} from "../components/useAddressFilters";
import { useCapabilities } from "../services/authorization";
import {
  useTasks,
  useTaskStats,
  useTaskTeam,
  type TaskFilters,
} from "../services/tasks";
import {
  getApplicationScrollElement,
  scrollApplicationTo,
} from "../shell/applicationScroll";
import { QUEUE_PRIORITIES } from "../support/inbox/supportQueueCatalog";
import { SupportSelect } from "../support/SupportSelect";
import { SearchField } from "../team/TeamBits";
import { TaskCard } from "./TaskCard";
import { NEW_TASK, TaskPanel } from "./TaskPanel";
import { tasksPageClasses } from "./taskLayout";
import { TeamOverview } from "./TeamOverview";

type View = "mine" | "given" | "team";
type StatusChip =
  "open" | "todo" | "doing" | "done" | "overdue" | "stuck" | "all";
const ANY = "any";
const STATUS_CHIPS: readonly StatusChip[] = [
  "open",
  "todo",
  "doing",
  "done",
  "overdue",
  "stuck",
  "all",
];
const SORTS = ["newest", "oldest", "due", "priority"] as const;
const ADDRESS_NAMES = [
  // Not a filter name: other panels change what they show by it.
  "view",
  // The chat the list is narrowed to.
  "room",
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.status,
  ADDRESS_KEYS.priority,
  ADDRESS_KEYS.sort,
  ADDRESS_KEYS.assignee,
] as const;
const PRIORITY_ORDER: readonly TaskPriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
];

/** /tasks(/:taskId): what is given to you, what you gave, and (for the team lead) everyone's. */
export function TasksPage() {
  const capabilities = useCapabilities();
  if (capabilities.isLoading) return <PageSkeleton />;
  const canSeeTeam =
    capabilities.can("tasks.read") || capabilities.can("tasks.manage");
  return <Tasks canSeeTeam={canSeeTeam} />;
}

function Tasks({ canSeeTeam }: { canSeeTeam: boolean }) {
  const { taskId } = useParams();
  const navigateItem = useItemNavigate();
  // The tab, search, filters and order are kept in the address: Back, a
  // reload, a shared link and the menu bring the same list back.
  const [address, setAddress] = useAddressFilters(ADDRESS_NAMES, {
    path: taskId && taskId !== NEW_TASK ? `/tasks/${taskId}` : "/tasks",
    list: "/tasks",
  });
  const view: View =
    address.view === "given"
      ? "given"
      : address.view === "team" && canSeeTeam
        ? "team"
        : "mine";
  // "N open tasks" in a chat opens the list of that chat's tasks.
  const roomId = /^[0-9a-f-]{36}$/i.test(address.room)
    ? address.room
    : undefined;
  const stats = useTaskStats(view, roomId);
  const team = useTaskTeam(view === "team");

  const search = address.q.trim();
  const searchBox = useSearchBox(search, (q) => setAddress({ q }));
  const chip = STATUS_CHIPS.find((id) => id === address.status) ?? "open";
  const priority =
    PRIORITY_ORDER.find((value) => value === address.priority) ?? ANY;
  const sort = SORTS.find((value) => value === address.sort) ?? "newest";
  // The team's tab only.
  const named = fullId(address.assignee);
  const assignee =
    view === "team" && (named === "none" || isUuid(named)) ? named : ANY;
  const people = team.data?.people ?? [];
  // Not among the names to choose from: the list is still loading or stops
  // before them (200), or they left the team with tasks still open.
  const unlisted =
    assignee !== ANY &&
    assignee !== "none" &&
    !people.some((person) => person.id === assignee);
  const setAssignee = (id: string) =>
    setAddress({ assignee: id === ANY ? "" : shortId(id) });

  const filters = useMemo<TaskFilters>(
    () => ({
      scope: view,
      sort,
      ...(roomId ? { roomId } : {}),
      ...(chip === "overdue"
        ? { overdue: "1" as const }
        : chip === "stuck"
          ? { stuck: "1" as const }
          : chip !== "all"
            ? { status: chip }
            : {}),
      ...(assignee !== ANY ? { assignee } : {}),
      ...(priority !== ANY ? { priority: priority as TaskPriority } : {}),
      ...(search ? { search } : {}),
    }),
    [view, sort, roomId, chip, assignee, priority, search],
  );
  const latestView = useRef({ taskId, filters });
  useEffect(() => {
    latestView.current = { taskId, filters };
  });
  const list = useTasks(filters);
  const tasks = list.data?.pages.flatMap((page) => page.items) ?? [];

  // The open task is kept in the address, so it can be shared and reloaded.
  const select = (nextId: string | null) => {
    navigateItem(
      `/tasks${nextId ? `/${nextId}` : ""}${window.location.search}`,
      { open: Boolean(taskId), closes: nextId === null },
    );
  };
  const selectedIndex = tasks.findIndex((task) => task.id === taskId);
  const prevId = selectedIndex > 0 ? tasks[selectedIndex - 1]?.id : undefined;
  const nextId = selectedIndex >= 0 ? tasks[selectedIndex + 1]?.id : undefined;

  // The list's address, for a link to it. Another tab keeps the search and the
  // order; status, priority and person start over.
  const listTo = (tab: View, room = roomId) => {
    const query = new URLSearchParams(
      Object.entries({
        ...address,
        view: tab === "mine" ? "" : tab,
        room: room ?? "",
        ...(tab === view ? {} : { status: "", priority: "", assignee: "" }),
      }).filter(([, value]) => value),
    ).toString();
    return `/tasks${query ? `?${query}` : ""}`;
  };
  const open = stats.data ? stats.data.todo + stats.data.doing : undefined;
  const chips = [
    { id: "open" as const, label: "Open", count: open },
    { id: "todo" as const, label: "To do", count: stats.data?.todo },
    { id: "doing" as const, label: "Doing", count: stats.data?.doing },
    { id: "done" as const, label: "Done", count: stats.data?.done },
    { id: "overdue" as const, label: "Overdue", count: stats.data?.overdue },
    { id: "stuck" as const, label: "Stuck", count: stats.data?.stuck },
    { id: "all" as const, label: "All" },
  ];
  const filtered =
    search || chip !== "open" || assignee !== ANY || priority !== ANY;

  return (
    <main className={tasksPageClasses} aria-labelledby="tasks-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeading
          id="tasks-title"
          title="Tasks"
          description="What is given to you, what you gave, and how it is going."
        />
        <div className="flex min-w-60 flex-1 items-center justify-end gap-2.5 max-sm:w-full max-sm:flex-col-reverse max-sm:items-stretch">
          <SearchField
            value={searchBox.text}
            onChange={searchBox.type}
            label="Search tasks"
            placeholder="Search by title, text or #number"
            shortcut
            className="max-w-sm max-sm:max-w-none"
          />
          <Button
            motion="static"
            elevation="flat"
            onClick={() => select(NEW_TASK)}
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            New task
          </Button>
        </div>
      </div>

      {roomId ? (
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-(--muted)">
          Only the tasks made in{" "}
          <span className="font-semibold text-(--text)">
            {tasks.find((task) => task.source.roomTitle)?.source.roomTitle ??
              "one chat"}
          </span>
          <Link
            to={listTo(view, "")}
            className="font-semibold text-(--accent-ink,var(--accent)) hover:underline"
          >
            Show all tasks
          </Link>
        </p>
      ) : null}

      <nav
        aria-label="Tasks"
        className="flex gap-1 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
      >
        <ViewTab
          to={listTo("mine")}
          active={view === "mine"}
          label="My tasks"
        />
        <ViewTab
          to={listTo("given")}
          active={view === "given"}
          label="Given by me"
        />
        {canSeeTeam ? (
          <ViewTab to={listTo("team")} active={view === "team"} label="Team" />
        ) : null}
      </nav>

      <FilterChips
        ariaLabel="Filter by status"
        items={chips}
        // Room for the count on a chip's corner, which the row would cut off.
        className="-mx-3 -my-3 px-3 py-3"
        value={chip}
        onChange={(next) => setAddress({ status: next === "open" ? "" : next })}
      />

      {view === "team" && stats.data?.people ? (
        <TeamOverview
          people={stats.data.people}
          selectedId={assignee !== ANY && assignee !== "none" ? assignee : null}
          onSelect={(personId) => setAssignee(personId ?? ANY)}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2.5">
        <p className="m-0 mr-auto text-sm text-(--muted)">
          {list.data
            ? `${tasks.length}${list.hasNextPage ? "+" : ""} ${tasks.length === 1 ? "task" : "tasks"}`
            : ""}
        </p>
        <div className="ml-auto flex flex-wrap gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
          {view === "team" ? (
            <SupportSelect
              value={assignee}
              onValueChange={setAssignee}
              ariaLabel="Assignee"
              className="w-48 max-sm:col-span-2 max-sm:w-full"
              options={[
                [ANY, "Assignee: Anyone"],
                ["none", "Nobody has it"],
                ...(unlisted
                  ? [
                      [
                        assignee,
                        stats.data?.people?.find(
                          ({ person }) => person.id === assignee,
                        )?.person.name ?? "One person",
                      ] as const,
                    ]
                  : []),
                ...people.map((person) => [person.id, person.name] as const),
              ]}
            />
          ) : null}
          <SupportSelect
            value={priority}
            onValueChange={(next) =>
              setAddress({ priority: next === ANY ? "" : next })
            }
            ariaLabel="Priority"
            className="w-44 max-sm:w-full"
            options={[
              [ANY, "All priorities"],
              ...PRIORITY_ORDER.map(
                (value) => [value, QUEUE_PRIORITIES[value].label] as const,
              ),
            ]}
          />
          <SupportSelect
            value={sort}
            onValueChange={(next) =>
              setAddress({ sort: next === "newest" ? "" : next })
            }
            ariaLabel="Sort"
            className="w-44 max-sm:w-full"
            options={[
              ["newest", "Latest activity"],
              ["oldest", "Oldest activity"],
              ["due", "Due soonest"],
              ["priority", "Highest priority"],
            ]}
          />
        </div>
      </div>

      <div>
        {list.isPending ? (
          <ListSkeleton />
        ) : list.error && !list.data ? (
          <ElevatedCard padded className="text-sm text-(--muted)">
            {list.error.message}{" "}
            <button
              type="button"
              onClick={() => void list.refetch()}
              className="font-semibold text-(--accent-ink,var(--accent)) hover:underline"
            >
              Try again
            </button>
          </ElevatedCard>
        ) : tasks.length === 0 ? (
          <ElevatedCard
            padded
            className="flex flex-col items-center gap-2 py-12 text-center"
          >
            <Tray
              size={36}
              weight="duotone"
              className="text-(--accent-ink,var(--accent))"
              aria-hidden="true"
            />
            <p className="m-0 font-semibold text-(--text)">No tasks here</p>
            <p className="m-0 text-sm text-(--muted)">
              {filtered
                ? "Nothing matches these filters."
                : view === "mine"
                  ? "Nothing is waiting for you."
                  : view === "given"
                    ? "Tasks you give to someone show up here."
                    : "Nobody on the team has a task yet."}
            </p>
          </ElevatedCard>
        ) : (
          <div className="flex flex-col gap-3">
            <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2.5 p-0">
              {tasks.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  selected={task.id === taskId}
                  onSelect={() => select(task.id)}
                  onReveal={revealInList}
                />
              ))}
            </ul>
            <InfiniteListEnd
              hasNextPage={Boolean(list.hasNextPage)}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={() => list.fetchNextPage()}
              isFetchNextPageError={list.isFetchNextPageError}
              label="tasks"
            />
          </div>
        )}
      </div>

      <TaskPanel
        taskId={taskId ?? null}
        onClose={() => select(null)}
        onCreated={select}
        onReopen={select}
        step={{
          hasPrev: selectedIndex > 0,
          hasNext:
            selectedIndex >= 0 &&
            (selectedIndex < tasks.length - 1 || Boolean(list.hasNextPage)),
          onPrev: () => {
            if (prevId) select(prevId);
          },
          onNext: () => {
            if (nextId) {
              select(nextId);
              return;
            }
            // The last one loaded: bring the next page and open its first.
            if (!list.hasNextPage || list.isFetchingNextPage) return;
            const requestedView = { taskId, filters };
            void list.fetchNextPage().then((result) => {
              // Another one opened, or the filters changed, while it loaded.
              const current = latestView.current;
              if (
                current.taskId !== requestedView.taskId ||
                current.filters !== requestedView.filters
              )
                return;
              const first = result.data?.pages.at(-1)?.items[0];
              if (first) select(first.id);
            });
          },
        }}
      />
    </main>
  );
}

function ViewTab({
  to,
  active,
  label,
}: {
  to: string;
  active: boolean;
  label: string;
}) {
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className="-mb-px inline-flex h-11 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-semibold text-(--muted) no-underline transition-colors hover:text-(--text) aria-[current=page]:border-(--accent) aria-[current=page]:text-(--text)"
    >
      {label}
    </Link>
  );
}

/** Stepped to with the panel's arrows: brought to the middle of the list when not fully in view. */
function revealInList(item: HTMLElement | null) {
  if (!item) return;
  const scroller = getApplicationScrollElement();
  const view = scroller?.getBoundingClientRect() ?? {
    top: 0,
    bottom: window.innerHeight,
    height: window.innerHeight,
  };
  const rect = item.getBoundingClientRect();
  if (rect.top >= view.top && rect.bottom <= view.bottom) return;
  const current = scroller ? scroller.scrollTop : window.scrollY;
  scrollApplicationTo({
    top: current + rect.top - view.top - (view.height - rect.height) / 2,
    behavior: "smooth",
  });
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2.5" aria-hidden="true">
      {[0, 1, 2, 3].map((row) => (
        <ElevatedCard
          key={row}
          as="div"
          className="flex items-start gap-3 px-4 py-4"
        >
          <span className="size-5 rounded-full bg-(--surface-strong)" />
          <span className="flex-1">
            <span className="block h-3.5 w-1/2 rounded bg-(--surface-strong)" />
            <span className="mt-2 block h-3 w-1/3 rounded bg-(--surface-strong)" />
          </span>
        </ElevatedCard>
      ))}
    </div>
  );
}

function PageSkeleton() {
  return (
    <main className={tasksPageClasses} aria-busy="true">
      <span className="block h-9 w-40 rounded-lg bg-(--surface-strong)" />
      <ListSkeleton />
    </main>
  );
}

export function TasksAccessDenied() {
  return (
    <main className={tasksPageClasses}>
      <ElevatedCard
        as="div"
        className="mx-auto mt-6 grid max-w-xl place-items-center p-10 text-center"
      >
        <span className="flex size-11 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-ink,var(--accent))">
          <ShieldWarning size={24} weight="bold" />
        </span>
        <h1 className="mt-3 text-lg font-semibold">Access denied</h1>
        <p className="mt-1 max-w-md text-sm text-(--muted)">
          Tasks are for people on the team.
        </p>
      </ElevatedCard>
    </main>
  );
}
