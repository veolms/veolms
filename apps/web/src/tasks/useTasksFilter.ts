import type { TaskListItem, TaskScope } from "@veolms/contracts";
import { useMemo } from "react";

import { fullId, isUuid, shortId } from "../components/addressIds";
import type { MultiSelectValue } from "../components/MultiSelectFilter";
import {
  ADDRESS_KEYS,
  readSelection,
  useAddressFilters,
  useSearchBox,
  writeSelection,
} from "../components/useAddressFilters";
import type { TaskFilters } from "../services/tasks";
import { useAuthStore } from "../store/auth.store";

export const STATUS_CHOICES = [
  "todo",
  "doing",
  "review",
  "done",
  "overdue",
  "stuck",
] as const;
export const PRIORITY_CHOICES = ["urgent", "high", "medium", "low"] as const;
/** The list opens on what is still open. */
export const DEFAULT_STATUSES: readonly string[] = ["todo", "doing", "review"];
export const DEFAULT_STATUS: MultiSelectValue = {
  selected: DEFAULT_STATUSES,
  mode: "include",
};
export const DEFAULT_PRIORITY: MultiSelectValue = {
  selected: [],
  mode: "include",
};
export const TASK_SORTS = [
  ["newest", "Latest activity"],
  ["oldest", "Oldest activity"],
  ["due", "Due soonest"],
  ["priority", "Highest priority"],
] as const;
export type TaskSortId = (typeof TASK_SORTS)[number][0];

const ADDRESS_NAMES = [
  // Not a filter name: other panels change what they show by it.
  "view",
  // The chat the list is narrowed to.
  "room",
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.status,
  ADDRESS_KEYS.exceptStatus,
  ADDRESS_KEYS.priority,
  ADDRESS_KEYS.exceptPriority,
  ADDRESS_KEYS.sort,
  ADDRESS_KEYS.assignee,
] as const;

/**
 * The Tasks page's list, search, filters and order, kept in the address: Back,
 * a reload, a shared link and the menu bring the same list back.
 */
export function useTasksFilter({
  returnTo,
  canSeeTeam,
}: {
  returnTo: { path: string; list: string };
  canSeeTeam: boolean;
}) {
  const [address, setAddress] = useAddressFilters(ADDRESS_NAMES, returnTo);
  const named = fullId(address.assignee);
  // An old or shared link to your own name in the team is "My tasks".
  const viewerId = useAuthStore((state) => state.user?.id);
  const view: TaskScope =
    address.view === "given"
      ? "given"
      : address.view === "team" && canSeeTeam && named !== viewerId
        ? "team"
        : "mine";
  // "N open tasks" in a chat opens the list of that chat's tasks.
  const roomId = /^[0-9a-f-]{36}$/i.test(address.room)
    ? address.room
    : undefined;
  const search = address.q.trim();
  const searchBox = useSearchBox(search, (q) => setAddress({ q }));
  const status = readSelection(
    address.status,
    address.xs,
    STATUS_CHOICES,
    DEFAULT_STATUSES,
  );
  const priority = readSelection(
    address.priority,
    address.xp,
    PRIORITY_CHOICES,
  );
  const sort: TaskSortId =
    TASK_SORTS.find(([id]) => id === address.sort)?.[0] ?? "newest";
  // One person of the team, whoever is in the list to choose from; "none" is
  // nobody.
  const assignee =
    view === "team" && (named === "none" || isUuid(named)) ? named : undefined;

  const statusKey = status.selected.join(",");
  const priorityKey = priority.selected.join(",");
  const filters = useMemo<TaskFilters>(
    () => ({
      scope: view,
      sort,
      ...(roomId ? { roomId } : {}),
      ...(statusKey
        ? {
            // The start list in the old word, which an older server reads too.
            status:
              statusKey === DEFAULT_STATUSES.join(",") &&
              status.mode !== "exclude"
                ? "open"
                : statusKey,
            ...(status.mode === "exclude"
              ? { exceptStatus: "1" as const }
              : {}),
          }
        : {}),
      ...(priorityKey
        ? {
            priority: priorityKey,
            ...(priority.mode === "exclude"
              ? { exceptPriority: "1" as const }
              : {}),
          }
        : {}),
      ...(assignee ? { assignee } : {}),
      ...(search ? { search } : {}),
    }),
    [
      view,
      sort,
      roomId,
      statusKey,
      status.mode,
      priorityKey,
      priority.mode,
      assignee,
      search,
    ],
  );

  const statusInUse =
    status.mode === "exclude" || statusKey !== DEFAULT_STATUSES.join(",");
  const whoseInUse = view !== "mine";

  const writeStatus = (value: MultiSelectValue) => {
    const { chosen, except } = writeSelection(value, DEFAULT_STATUSES);
    return { status: chosen, xs: except };
  };
  const writePriority = (value: MultiSelectValue) => {
    const { chosen, except } = writeSelection(value);
    return { priority: chosen, xp: except };
  };

  return {
    address,
    view,
    roomId,
    search,
    searchBox,
    status,
    priority,
    sort,
    assignee,
    filters,
    /** Something narrows the list: the number found shows, with a way out. */
    narrowed: Boolean(search || statusInUse || priorityKey || whoseInUse),
    statusInUse,
    /** How many filters stand away from how the page opens. */
    inUse: [whoseInUse, statusInUse, priorityKey, sort !== "newest"].filter(
      Boolean,
    ).length,
    setStatus: (value: MultiSelectValue) => setAddress(writeStatus(value)),
    setPriority: (value: MultiSelectValue) => setAddress(writePriority(value)),
    setSort: (next: TaskSortId) =>
      setAddress({ sort: next === "newest" ? "" : next }),
    /** My tasks, Given by me, the team, or one of the team. */
    setWhose: (next: TaskScope, person?: string) =>
      setAddress({
        view: next === "mine" ? "" : next,
        assignee: person ? (person === "none" ? person : shortId(person)) : "",
      }),
    /** Every filter and the search; the order stays. */
    clear: () => {
      searchBox.empty();
      setAddress({
        view: "",
        q: "",
        status: "",
        xs: "",
        priority: "",
        xp: "",
        assignee: "",
      });
    },
    /** The window's Reset: the filters and the order, not the search. */
    reset: () =>
      setAddress({
        view: "",
        status: "",
        xs: "",
        priority: "",
        xp: "",
        assignee: "",
        sort: "",
      }),
    showAllChats: () => setAddress({ room: "" }),
  };
}

export type TasksFilter = ReturnType<typeof useTasksFilter>;

/** Whether a task, as it now is, still belongs in the list shown. */
export function belongsInList(
  task: Omit<TaskListItem, "canChange">,
  { view, status, priority, assignee }: TasksFilter,
  viewerId: string | undefined,
): boolean {
  if (view === "mine" && task.assignee?.id !== viewerId) return false;
  if (view === "given" && task.assignee?.id === viewerId) return false;
  if (assignee && (task.assignee?.id ?? "none") !== assignee) return false;
  const passes = ({ selected, mode }: MultiSelectValue, is: string[]) =>
    selected.length === 0 ||
    selected.some((value) => is.includes(value)) !== (mode === "exclude");
  return (
    passes(status, [
      task.status,
      task.overdue ? "overdue" : "",
      task.stuck ? "stuck" : "",
    ]) && passes(priority, [task.priority])
  );
}
