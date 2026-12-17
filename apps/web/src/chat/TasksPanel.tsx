import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import type { ChatMessage, ChatTaskStatus } from "@veolms/contracts";
import { useMemo, useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { getApiError } from "../lib/api-error";
import { useChatTask, useChatTasks } from "../services/chat";
import { ChatAvatar } from "./ChatAvatar";
import { DrawerHeader } from "./ChatControls";
import { TASK_STATUSES, taskOverdue } from "./chatTasks";
import { TaskRow } from "./TaskRow";

const WHOSE = [
  { id: "everyone", label: "Everyone" },
  { id: "mine", label: "Mine" },
] as const;

/**
 * Rows by the person who has them (people with a late task first, then
 * the newest), late tasks first inside each. `none` holds the unassigned.
 */
function groupByAssignee(messages: readonly ChatMessage[]) {
  const sorted = [...messages].sort(
    (a, b) =>
      Number(taskOverdue(b.task!)) - Number(taskOverdue(a.task!)) ||
      b.seq - a.seq,
  );
  const groups = new Map<
    string,
    { name: string; avatarUrl: string | null; messages: ChatMessage[] }
  >();
  for (const message of sorted) {
    const person = message.task?.assignee ?? null;
    const key = person?.id ?? "none";
    const group = groups.get(key) ?? {
      name: person?.name ?? "Unassigned",
      avatarUrl: person?.avatarUrl ?? null,
      messages: [],
    };
    group.messages.push(message);
    groups.set(key, group);
  }
  return [...groups];
}

/**
 * A chat's tasks (messages marked as tasks): To do, Doing or Done, all or
 * just yours, grouped by who has them. A circle moves a task on, picking
 * one jumps to its message. Beside the chat like search and starred messages.
 */
export function TasksPanel({
  roomId,
  onClose,
  onJumpTo,
  onToast,
}: {
  roomId: string;
  onClose: () => void;
  onJumpTo: (seq: number) => void;
  onToast: (message: string) => void;
}) {
  const [status, setStatus] = useState<ChatTaskStatus>("todo");
  const [whose, setWhose] = useState<"everyone" | "mine">("everyone");
  const tasks = useChatTasks(roomId, status, whose === "mine");
  const change = useChatTask();
  const messages = useMemo(
    () => (tasks.data?.pages ?? []).flatMap((page) => page.messages),
    [tasks.data],
  );
  const groups = useMemo(() => groupByAssignee(messages), [messages]);

  return (
    <aside
      aria-label="Tasks"
      className="flex h-full min-h-0 w-full flex-col bg-(--chat-panel)"
    >
      <DrawerHeader title="Tasks" onClose={onClose} />
      <div className="flex flex-col gap-2 px-3 pt-3 pb-2">
        <FilterChips
          ariaLabel="Show tasks"
          value={status}
          onChange={setStatus}
          items={TASK_STATUSES.map((s) => ({ id: s.id, label: s.label }))}
        />
        <FilterChips
          ariaLabel="Whose tasks"
          value={whose}
          onChange={setWhose}
          items={WHOSE}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {tasks.isError ? (
          <p className="m-0 px-6 py-10 text-center text-[0.86rem] text-(--muted)">
            {getApiError(tasks.error).message}
          </p>
        ) : tasks.isLoading ? (
          <p className="m-0 px-6 py-10 text-center text-[0.86rem] text-(--muted)">
            Loading…
          </p>
        ) : messages.length === 0 ? (
          <div className="px-8 py-12 text-center">
            <ListChecks
              size={40}
              className="mx-auto text-(--muted)"
              aria-hidden="true"
            />
            <p className="m-0 mt-3 text-[0.88rem] text-(--muted)">
              {status === "done"
                ? "No finished tasks yet."
                : whose === "mine"
                  ? "Nothing for you here."
                  : "No tasks here. Make a message a task from its menu."}
            </p>
          </div>
        ) : (
          groups.map(([key, group]) => (
            <section key={key} aria-label={group.name} className="mb-2">
              <h3 className="m-0 flex items-center gap-2 px-3 pt-3 pb-1 text-[0.78rem] font-semibold text-(--text-secondary)">
                <ChatAvatar name={group.name} url={group.avatarUrl} size="xs" />
                <span className="min-w-0 flex-1 truncate">{group.name}</span>
                <span className="font-normal text-(--muted)">
                  {group.messages.length}
                </span>
              </h3>
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {group.messages.map((message) => (
                  <TaskRow
                    key={message.id}
                    message={message}
                    showAssignee={false}
                    busy={change.isPending}
                    onJump={() => onJumpTo(message.seq)}
                    onMove={(next) =>
                      change.mutate(
                        {
                          roomId,
                          seq: message.seq,
                          change: "update",
                          task: { status: next },
                        },
                        { onError: (e) => onToast(getApiError(e).message) },
                      )
                    }
                  />
                ))}
              </ul>
            </section>
          ))
        )}
        <InfiniteListEnd
          hasNextPage={Boolean(tasks.hasNextPage)}
          isFetchingNextPage={tasks.isFetchingNextPage}
          fetchNextPage={tasks.fetchNextPage}
          label="tasks"
        />
      </div>
    </aside>
  );
}
