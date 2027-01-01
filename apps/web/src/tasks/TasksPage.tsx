import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { ShieldWarningIcon as ShieldWarning } from "@phosphor-icons/react/ShieldWarning";
import { TrayIcon as Tray } from "@phosphor-icons/react/Tray";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { PauseCircleIcon as PauseCircle } from "@phosphor-icons/react/PauseCircle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import type { TaskPerson } from "@veolms/contracts";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useParams } from "react-router";
import {
  isItemStillOpen,
  useItemNavigate,
} from "../navigation/useItemNavigate";

import { Button } from "../components/Button";
import { ElevatedCard } from "../components/ElevatedCard";
import { filterControlClasses } from "../components/FilterBar";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { PageHeading } from "../components/PageHeading";
import { StatBoxes } from "../components/StatBoxes";
import { useStartDirectChat } from "../chat/useStartDirectChat";
import { useCompactList } from "../coupons/useCompactList";
import { useStableHandlers } from "../learning/discussion/useStableHandlers";
import { useCapabilities } from "../services/authorization";
import { useTasks, useTaskStats, useTaskTeam } from "../services/tasks";
import {
  getApplicationScrollElement,
  scrollApplicationTo,
} from "../shell/applicationScroll";
import { useExtensionPageSidebarPreferences } from "../shell/extensionPageOutlet";
import { getNavigationIconColor } from "../shell/navigation";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { useAuthStore } from "../store/auth.store";
import { NEW_TASK, TaskPanel } from "./TaskPanel";
import { taskColumns, taskOpenColumns, TaskRow } from "./TaskRow";
import { tasksPageClasses } from "./taskLayout";
import { TasksFiltersBar } from "./TasksFiltersBar";
import { TaskProfileContext } from "./TaskProfile";
import { TASK_OVERDUE_TONE } from "./taskCatalog";
import {
  focusNewTaskButton,
  focusRowIfLost,
  useListKeyboard,
} from "./useListKeyboard";
import { useStableOrder } from "./useStableOrder";
import { useTaskChanges } from "./useTaskChanges";
import { belongsInList, useTasksFilter } from "./useTasksFilter";

/** /tasks(/:taskId): what is given to you, what you gave, and (for the team lead) everyone's. */
export function TasksPage() {
  const capabilities = useCapabilities();
  if (capabilities.isLoading) return <PageSkeleton />;
  const canSeeTeam =
    capabilities.can("tasks.read") || capabilities.can("tasks.manage");
  return (
    <Tasks canSeeTeam={canSeeTeam} manages={capabilities.can("tasks.manage")} />
  );
}

/** One list, so that rows waiting for the team are not drawn again. */
const NO_PEOPLE: readonly TaskPerson[] = [];

function Tasks({
  canSeeTeam,
  manages,
}: {
  canSeeTeam: boolean;
  manages: boolean;
}) {
  const { taskId } = useParams();
  const navigateItem = useItemNavigate();
  const viewerId = useAuthStore((state) => state.user?.id);
  const sidebarPreferences = useExtensionPageSidebarPreferences();
  const [teamWanted, setTeamWanted] = useState(false);
  const wantTeam = useCallback(() => setTeamWanted(true), []);
  const namesAPerson = new URLSearchParams(
    typeof window === "undefined" ? "" : window.location.search,
  ).has("assignee");
  const team = useTaskTeam(teamWanted || namesAPerson);
  const people = team.data?.people;
  const filter = useTasksFilter({
    returnTo: {
      path: taskId && taskId !== NEW_TASK ? `/tasks/${taskId}` : "/tasks",
      list: "/tasks",
    },
    canSeeTeam,
  });
  const { view, roomId, filters } = filter;
  // The numbers are of the list's person, whatever else is filtered.
  const stats = useTaskStats(view, roomId, true, filter.assignee);
  const teamStats = useTaskStats("team", undefined, canSeeTeam && teamWanted);
  const teamCounts = useDeferredValue(teamStats.data?.people);
  const noteOf = useCallback(
    (userId: string) => {
      if (!teamCounts) return undefined;
      const counts = teamCounts.find((row) => row.person?.id === userId);
      if (
        !counts ||
        !(counts.todo + counts.doing + counts.review + counts.overdue)
      )
        return "No open tasks";
      return (
        <>
          {counts.todo} to do, {counts.doing} doing, {counts.review} in review
          {counts.overdue ? (
            <span className={TASK_OVERDUE_TONE}>
              , {counts.overdue} overdue
            </span>
          ) : null}
        </>
      );
    },
    [teamCounts],
  );

  const list = useTasks(filters);
  const keepKeyboard = useListKeyboard();
  const changes = useTaskChanges((task) =>
    belongsInList(task, filter, viewerId),
  );
  // A changed task stays where it is until the filters or the order change.
  const loaded = useStableOrder(
    list.data?.pages.flatMap((page) => page.items) ?? [],
    JSON.stringify(filters),
    list.isFetching,
  );
  // The team is asked for at the first touch, and every row's menu holds it:
  // the rows take it a few at a time, or it held a phone still in the middle
  // of the scroll that the touch began.
  const rowTeam = useDeferredValue(people ?? NO_PEOPLE);
  const total = list.data?.pages.at(-1)?.total;
  const quarterHour = Math.floor(Date.now() / 900_000);

  const latestView = useRef({ taskId, filters });
  useEffect(() => {
    latestView.current = { taskId, filters };
  });
  // The open task is kept in the address, so it can be shared and reloaded.
  const select = (nextId: string | null) => {
    navigateItem(
      `/tasks${nextId ? `/${nextId}` : ""}${window.location.search}`,
      { open: Boolean(taskId), closes: nextId === null },
    );
  };
  const selectedIndex = loaded.findIndex((task) => task.id === taskId);
  const prevId = selectedIndex > 0 ? loaded[selectedIndex - 1]?.id : undefined;
  const nextId = selectedIndex >= 0 ? loaded[selectedIndex + 1]?.id : undefined;

  const { ref, filterBarRef, compact } = useCompactList();
  const beside = Boolean(taskId) && !compact;
  const openChat = useStartDirectChat({ onError: changes.say });
  const { onMessage, ...rowHandlers } = useStableHandlers({
    change: changes.change,
    forward: changes.forward,
    onMessage: openChat.openDirectByUserId,
    // Pressed again, the open one closes.
    onOpen: (id: string) =>
      select(id === taskId && isItemStillOpen("/tasks") ? null : id),
  });
  // The same until the counts change: a new one would draw every row's faces.
  const profiles = useMemo(
    () => ({ viewerId, noteOf, onMessage, onWanted: wantTeam }),
    [viewerId, noteOf, onMessage, wantTeam],
  );

  // Beyond which of the three lists it is: something to take off.
  const canClear = Boolean(
    filter.search ||
    filter.statusInUse ||
    filter.priority.selected.length ||
    filter.assignee,
  );
  const color = getNavigationIconColor("Tasks", sidebarPreferences);
  // A sheet or slide-over shuts the page off, to a screen reader too: the
  // message, and its Undo, then go inside it.
  const covered = useSidePanelVariant() !== "desktop" && Boolean(taskId);
  const notice = changes.notice ? (
    <div
      role="status"
      data-task-undo={changes.notice.taskId}
      className="fixed bottom-[calc(1.5rem+var(--app-inset-bottom,0px))] left-1/2 z-1500 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl bg-(--text) px-4 py-2.5 text-sm font-semibold text-(--canvas) shadow-lg max-[780px]:bottom-[calc(5rem+var(--app-inset-bottom,0px)+var(--side-panel-below-edge,0px))]"
    >
      {changes.notice.text}
      {changes.notice.undo ? (
        <button
          type="button"
          aria-disabled={changes.notice.saving || undefined}
          onClick={changes.notice.saving ? undefined : changes.notice.undo}
          className="aria-disabled:cursor-progress aria-disabled:opacity-55 min-h-8 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-sm! font-bold! text-(--canvas) underline"
        >
          Undo
        </button>
      ) : null}
    </div>
  ) : null;

  return (
    <TaskProfileContext value={profiles}>
      <main
        ref={ref}
        onFocus={keepKeyboard}
        className={`@container ${tasksPageClasses} gap-0!`}
        aria-labelledby="tasks-title"
      >
        <TasksHeading color={color} onNewTask={() => select(NEW_TASK)} />

        <StatBoxes stats={taskStatBoxes(stats.data)} />

        {roomId ? (
          <p className="m-0 mb-3 flex flex-wrap items-center gap-2 text-sm text-(--muted)">
            Only the tasks made in{" "}
            <span className="font-semibold text-(--text)">
              {loaded.find((task) => task.source.roomTitle)?.source.roomTitle ??
                "one chat"}
            </span>
            <button
              type="button"
              onClick={filter.showAllChats}
              className="cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold text-(--accent-ink,var(--accent)) hover:underline"
            >
              Show all tasks
            </button>
          </p>
        ) : null}

        <TasksFiltersBar
          ref={filterBarRef}
          compact={compact}
          total={total}
          filter={filter}
          canSeeTeam={canSeeTeam}
          team={people ?? []}
          viewerId={viewerId}
          onTeamWanted={wantTeam}
        />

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
        ) : loaded.length === 0 ? (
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
              {canClear
                ? "Nothing matches these filters."
                : view === "mine"
                  ? "Nothing is waiting for you."
                  : view === "given"
                    ? "Tasks you give to someone show up here."
                    : "Nobody on the team has a task yet."}
            </p>
            {canClear ? (
              <button
                type="button"
                onClick={filter.clear}
                className="cursor-pointer border-0 bg-transparent text-sm font-semibold text-(--accent-ink,var(--accent)) hover:underline"
              >
                Clear filters
              </button>
            ) : null}
          </ElevatedCard>
        ) : (
          <div className="flex flex-col gap-3">
            <ElevatedCard as="div" className="overflow-clip">
              {compact ? null : (
                <div
                  aria-hidden="true"
                  className={`h-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[0.6875rem] font-bold tracking-[0.06em] text-(--muted) uppercase ${beside ? taskOpenColumns : taskColumns}`}
                >
                  <span className="col-span-2">Task</span>
                  <span>Status</span>
                  <span>Priority</span>
                  <span>{beside ? "" : "Assigned to"}</span>
                  <span>Due</span>
                </div>
              )}
              <ul aria-label="Tasks list" className="m-0 list-none p-0">
                {loaded.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    viewerId={viewerId}
                    manages={manages}
                    team={rowTeam}
                    onTeamWanted={wantTeam}
                    open={task.id === taskId}
                    quarterHour={quarterHour}
                    beside={beside}
                    compact={compact}
                    {...rowHandlers}
                    onReveal={revealInList}
                  />
                ))}
              </ul>
            </ElevatedCard>
            <InfiniteListEnd
              hasNextPage={Boolean(list.hasNextPage)}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={() => list.fetchNextPage()}
              isFetchNextPageError={list.isFetchNextPageError}
              label="tasks"
            />
          </div>
        )}

        {covered ? null : notice}

        <TaskPanel
          taskId={taskId ?? null}
          changes={changes}
          notice={covered ? notice : null}
          onClose={() => {
            select(null);
            if (taskId && taskId !== NEW_TASK) focusRowIfLost(taskId);
            else focusNewTaskButton();
          }}
          onCreated={select}
          onReopen={select}
          step={{
            hasPrev: selectedIndex > 0,
            hasNext:
              selectedIndex >= 0 &&
              (selectedIndex < loaded.length - 1 || Boolean(list.hasNextPage)),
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
    </TaskProfileContext>
  );
}

function taskStatBoxes(counts: ReturnType<typeof useTaskStats>["data"]) {
  const stats = [
    ["To do", counts?.todo, Circle, "var(--text)", "bold"],
    ["Doing", counts?.doing, CircleHalf, "#f5b83d", "fill"],
    ["Manual review", counts?.review, Eye, "#a78bfa", "fill"],
    ["Overdue", counts?.overdue, Clock, "#fb7185", "fill"],
    ["Stuck", counts?.stuck, PauseCircle, "#fb923c", "fill"],
  ] as const;
  return stats.map(([label, value, icon, color, weight]) => ({
    label,
    value,
    icon,
    weight,
    color,
  }));
}

/** Without `onNewTask` the button only keeps its place. */
function TasksHeading({
  color,
  onNewTask,
}: {
  color: string;
  onNewTask?: () => void;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <PageHeading
        id="tasks-title"
        copyClassName="min-w-0 flex-1 @max-[27rem]:[&>p]:hidden"
        title="Tasks"
        icon={
          <ListChecks
            size={28}
            weight="fill"
            aria-hidden="true"
            style={{ color }}
            className="shrink-0"
          />
        }
        description="What is given to you, what you gave, and how it is going."
      />
      <Button
        motion="static"
        elevation="flat"
        className={`rounded-xl! text-sm! font-semibold! ${onNewTask ? "" : "invisible"}`}
        data-new-task={onNewTask ? "" : undefined}
        onClick={onNewTask}
      >
        <Plus size={16} weight="bold" aria-hidden="true" />
        New task
      </Button>
    </div>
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

/** The list while it loads: its card, with rows as high as the real ones. */
function ListSkeleton() {
  return (
    <ElevatedCard as="div" className="overflow-clip" aria-hidden="true">
      <div className="h-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] @max-[699px]:hidden" />
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <div
          key={row}
          className="flex h-19 items-center gap-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-5 last:border-b-0 @max-[699px]:h-28 @max-[699px]:items-start @max-[699px]:px-3.5 @max-[699px]:pt-3"
        >
          <span className="size-11 shrink-0 rounded-full bg-(--surface-strong)" />
          <span className="flex-1">
            <span className="block h-3.5 w-1/2 rounded bg-(--surface-strong)" />
            <span className="mt-2 block h-3 w-1/3 rounded bg-(--surface-strong)" />
          </span>
        </div>
      ))}
    </ElevatedCard>
  );
}

/**
 * Before it is known what this person may do: heading, numbers and filters
 * where the page puts them, so the list does not jump down under them.
 */
function PageSkeleton() {
  return (
    <main
      className={`@container ${tasksPageClasses} gap-0!`}
      aria-busy="true"
      aria-label="Tasks"
    >
      <TasksHeading color="var(--muted)" />
      <StatBoxes stats={taskStatBoxes(undefined)} />
      <div className={`${filterControlClasses} mb-4`} />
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
