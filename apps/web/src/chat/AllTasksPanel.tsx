import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import type { ChatTaskStatus } from "@veolms/contracts";
import { useMemo, useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import { useAllChatTasks, useChatTask } from "../services/chat";
import { useCapabilities } from "../services/authorization";
import { ChatAvatar } from "./ChatAvatar";
import { ListPanelHeader } from "./ChatControls";
import { TASK_STATUSES } from "./chatTasks";
import { TaskPage } from "./TaskPage";
import { TaskRow } from "./TaskRow";
import { TeamTasksView } from "./TeamTasksView";

type Scope = "mine" | "given" | "team";

/**
 * Tasks from every task chat the person is in (staff). At the top, one line
 * per person with their to do, doing and overdue counts: a tap shows just
 * that person's tasks. Then Everyone / Me and the status, and the list,
 * which loads as it scrolls; a row jumps to its message.
 */
export function AllTasksPanel({
  viewerId,
  onBack,
  onOpen,
  onToast,
}: {
  viewerId: string | null;
  onBack: () => void;
  onOpen: (roomId: string, seq: number) => void;
  onToast: (message: string) => void;
}) {
  const [scope, setScope] = useState<Scope>("mine");
  const [openTask, setOpenTask] = useState<string | null>(null);
  const isTaskAdmin = useCapabilities().can("chat.manage");
  const scopes: Array<{ id: Scope; label: string }> = [
    { id: "mine", label: "My tasks" },
    ...(isTaskAdmin ? [{ id: "team" as const, label: "Team" }] : []),
    { id: "given", label: "Given by me" },
  ];
  const [status, setStatus] = useState<ChatTaskStatus>("todo");
  // "everyone", "me" or a person's id (picked from the summary).
  const [person, setPerson] = useState("everyone");
  const tasks = useAllChatTasks(
    status,
    person === "everyone" ? undefined : person,
  );
  const change = useChatTask();
  const items = useMemo(
    () => (tasks.data?.pages ?? []).flatMap((page) => page.items),
    [tasks.data],
  );
  const summary = tasks.data?.pages[0]?.summary ?? [];
  const picked =
    person !== "everyone" && person !== "me"
      ? summary.find((line) => line.person.id === person)?.person
      : undefined;
  const whose = [
    { id: "everyone", label: "Everyone" },
    { id: "me", label: "Me" },
    ...(picked ? [{ id: picked.id, label: picked.name }] : []),
  ];

  if (openTask) {
    return (
      <TaskPage
        taskId={openTask}
        viewerId={viewerId}
        onBack={() => setOpenTask(null)}
        onToast={onToast}
        onOpenChat={onOpen}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListPanelHeader title="Tasks" onBack={onBack} />
      <FilterChips
        ariaLabel="Which tasks"
        value={scope}
        onChange={setScope}
        items={scopes}
        className="px-3 pb-2"
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {scope !== "mine" ? (
          <TeamTasksView view={scope} onOpenTask={setOpenTask} />
        ) : null}
        {scope === "mine" && summary.length > 0 ? (
          <ul
            aria-label="Tasks per person"
            className="m-0 mb-2 flex list-none flex-col gap-0.5 p-0"
          >
            {summary.map((line) => {
              const mine = line.person.id === viewerId;
              const target = mine ? "me" : line.person.id;
              const selected = person === target || person === line.person.id;
              return (
                <li key={line.person.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setPerson(selected ? "everyone" : target)}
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
                      {mine ? `${line.person.name} (you)` : line.person.name}
                    </span>
                    <span className="flex shrink-0 gap-2 text-[0.76rem] text-(--muted)">
                      <span>{line.todo} to do</span>
                      <span>{line.doing} doing</span>
                      {line.overdue > 0 ? (
                        <span className="font-semibold text-(--danger)">
                          {line.overdue} overdue
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {scope === "mine" ? (
          <div className="flex flex-col gap-2 pb-2">
            <FilterChips
              ariaLabel="Whose tasks"
              value={person}
              onChange={setPerson}
              items={whose}
              className="px-1"
            />
            <FilterChips
              ariaLabel="Show tasks"
              value={status}
              onChange={setStatus}
              items={TASK_STATUSES.map((s) => ({ id: s.id, label: s.label }))}
              className="px-1"
            />
          </div>
        ) : null}
        {scope !== "mine" ? null : tasks.isError ? (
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
              No tasks here. Make a message a task from its menu.
            </p>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {items.map((item) => (
              <TaskRow
                key={item.message.id}
                message={item.message}
                chatName={item.roomTitle}
                showAssignee
                busy={change.isPending}
                onJump={() => onOpen(item.roomId, item.message.seq)}
                onDetails={() => setOpenTask(item.message.task!.id)}
                onMove={(next) =>
                  change.mutate(
                    {
                      roomId: item.roomId,
                      seq: item.message.seq,
                      change: "update",
                      task: { status: next },
                    },
                    { onError: (e) => onToast(getApiError(e).message) },
                  )
                }
              />
            ))}
          </ul>
        )}
        {scope === "mine" ? (
          <InfiniteListEnd
            hasNextPage={Boolean(tasks.hasNextPage)}
            isFetchingNextPage={tasks.isFetchingNextPage}
            fetchNextPage={tasks.fetchNextPage}
            label="tasks"
          />
        ) : null}
      </div>
    </div>
  );
}
