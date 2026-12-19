import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import type { ChatTaskStatus, ChatTaskSummary } from "@veolms/contracts";
import { useMemo, useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { TimeAgo } from "../components/TimeAgo";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import { useTaskOverview } from "../services/chat";
import { ChatAvatar } from "./ChatAvatar";
import { dueLabel, TASK_STATUSES, taskStatusLabel } from "./chatTasks";
import { STATUS_ICON } from "./TaskChip";

function SummaryRow({
  task,
  onOpen,
}: {
  task: ChatTaskSummary;
  onOpen: () => void;
}) {
  const Icon = STATUS_ICON[task.status];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer items-start gap-3 rounded-xl border-0 bg-transparent px-3 py-3 text-left text-(--text) hover:bg-(--chat-hover)"
      >
        <Icon
          size={22}
          weight={task.status === "todo" ? "regular" : "fill"}
          className="mt-0.5 shrink-0 text-(--accent-ink)"
          aria-hidden="true"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            className={cn(
              "line-clamp-2 text-[0.9rem] font-medium",
              task.status === "done" && "text-(--muted) line-through",
            )}
          >
            {task.title}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.76rem] text-(--muted)">
            {task.assignee ? (
              <span className="flex items-center gap-1">
                <ChatAvatar
                  name={task.assignee.name}
                  url={task.assignee.avatarUrl}
                  size="xs"
                />
                <span className="max-w-32 truncate">{task.assignee.name}</span>
              </span>
            ) : null}
            {task.forwardedBy ? (
              <span>Forwarded by {task.forwardedBy.name}</span>
            ) : task.assignedBy ? (
              <span>From {task.assignedBy.name}</span>
            ) : null}
            {task.dueOn ? (
              <span
                className={cn(task.overdue && "font-semibold text-(--danger)")}
              >
                {task.overdue ? "Overdue · " : "Due "}
                {dueLabel(task.dueOn)}
              </span>
            ) : null}
            {task.stuck ? (
              <span className="font-semibold text-(--danger)">Stuck</span>
            ) : null}
            <span>
              {taskStatusLabel(task.status)}{" "}
              <TimeAgo value={task.statusChangedAt} />
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * Tasks wherever they are: "team" is everyone's (task admins), "given" the
 * ones you gave or forwarded to others, which you can follow from here. A
 * line per person on top (to do, doing, late, stuck); a tap narrows the list
 * to them. A row opens the task's page.
 */
export function TeamTasksView({
  view,
  onOpenTask,
}: {
  view: "team" | "given";
  onOpenTask: (taskId: string) => void;
}) {
  const [status, setStatus] = useState<ChatTaskStatus>("todo");
  const [person, setPerson] = useState<string | undefined>(undefined);
  const tasks = useTaskOverview(view, status, person);
  const items = useMemo(
    () => (tasks.data?.pages ?? []).flatMap((page) => page.items),
    [tasks.data],
  );
  const summary = tasks.data?.pages[0]?.summary ?? [];

  return (
    <>
      {summary.length > 0 ? (
        <ul
          aria-label="Tasks per person"
          className="m-0 mb-2 flex list-none flex-col gap-0.5 p-0"
        >
          {summary.map((line) => {
            const selected = person === line.person.id;
            return (
              <li key={line.person.id}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() =>
                    setPerson(selected ? undefined : line.person.id)
                  }
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-xl border-0 px-3 py-2 text-left text-(--text) hover:bg-(--chat-hover)",
                    selected
                      ? "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]"
                      : "bg-transparent",
                  )}
                >
                  <ChatAvatar
                    name={line.person.name}
                    url={line.person.avatarUrl}
                    size="sm"
                  />
                  <span className="min-w-0 flex-1 truncate text-[0.9rem] font-medium">
                    {line.person.name}
                  </span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-x-2 text-[0.76rem] text-(--muted)">
                    <span>{line.todo} to do</span>
                    <span>{line.doing} doing</span>
                    {line.overdue > 0 ? (
                      <span className="font-semibold text-(--danger)">
                        {line.overdue} overdue
                      </span>
                    ) : null}
                    {line.stuck > 0 ? (
                      <span className="font-semibold text-(--danger)">
                        {line.stuck} stuck
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="pb-2">
        <FilterChips
          ariaLabel="Show tasks"
          value={status}
          onChange={setStatus}
          items={TASK_STATUSES.map((s) => ({ id: s.id, label: s.label }))}
          className="px-1"
        />
      </div>
      {tasks.isError ? (
        <p className="m-0 px-6 py-10 text-center text-[0.86rem] text-(--muted)">
          {getApiError(tasks.error).message}
        </p>
      ) : tasks.isLoading ? (
        <p className="m-0 px-6 py-10 text-center text-[0.86rem] text-(--muted)">
          Loading…
        </p>
      ) : items.length === 0 ? (
        <div className="px-8 py-12 text-center">
          <ListChecks
            size={40}
            className="mx-auto text-(--muted)"
            aria-hidden="true"
          />
          <p className="m-0 mt-3 text-[0.88rem] text-(--muted)">
            {view === "given"
              ? "Tasks you give or forward to others show here, so you can follow them."
              : "No tasks here."}
          </p>
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {items.map((task) => (
            <SummaryRow
              key={task.id}
              task={task}
              onOpen={() => onOpenTask(task.id)}
            />
          ))}
        </ul>
      )}
      <InfiniteListEnd
        hasNextPage={Boolean(tasks.hasNextPage)}
        isFetchingNextPage={tasks.isFetchingNextPage}
        fetchNextPage={tasks.fetchNextPage}
        label="tasks"
      />
    </>
  );
}
