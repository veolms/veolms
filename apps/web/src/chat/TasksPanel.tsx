import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import type { ChatTaskStatus } from "@veolms/contracts";
import { useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { getApiError } from "../lib/api-error";
import { useChatTask, useChatTasks } from "../services/chat";
import { DrawerHeader } from "./ChatControls";
import { listTime } from "./chatFormat";
import { pinnedPreview } from "./Conversation";

const FILTERS = [
  { id: "open", label: "Open" },
  { id: "done", label: "Done" },
] as const;

/**
 * A chat's tasks (messages marked as tasks), newest first, Open or Done;
 * picking one jumps to the message, the circle on its left finishes it or
 * opens it again. Beside the chat like search and starred messages.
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
  const [status, setStatus] = useState<ChatTaskStatus>("open");
  const tasks = useChatTasks(roomId, status);
  const change = useChatTask();
  const messages = (tasks.data?.pages ?? []).flatMap((page) => page.messages);

  return (
    <aside
      aria-label="Tasks"
      className="flex h-full min-h-0 w-full flex-col bg-(--chat-panel)"
    >
      <DrawerHeader title="Tasks" onClose={onClose} />
      <FilterChips
        ariaLabel="Show tasks"
        value={status}
        onChange={setStatus}
        items={FILTERS}
        className="px-3 pt-3 pb-2"
      />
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
              {status === "open"
                ? "No open tasks. Make a message a task from its menu."
                : "No finished tasks yet."}
            </p>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {messages.map((message) => {
              const Icon = status === "done" ? CheckCircle : Circle;
              return (
                <li key={message.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    disabled={change.isPending}
                    onClick={() =>
                      change.mutate(
                        {
                          roomId,
                          seq: message.seq,
                          change: status === "done" ? "open" : "done",
                        },
                        { onError: (e) => onToast(getApiError(e).message) },
                      )
                    }
                    aria-label={
                      status === "done"
                        ? "Open this task again"
                        : "Mark this task done"
                    }
                    className="mt-2 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--accent-ink) hover:bg-(--chat-hover)"
                  >
                    <Icon
                      size={22}
                      weight={status === "done" ? "fill" : "regular"}
                      aria-hidden="true"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => onJumpTo(message.seq)}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 rounded-xl border-0 bg-transparent px-3 py-3 text-left text-(--text) hover:bg-(--chat-hover)"
                  >
                    <span className="flex items-center gap-2 text-[0.76rem] text-(--muted)">
                      <span className="min-w-0 flex-1 truncate font-semibold text-(--accent-ink)">
                        {message.sender?.name ?? "Someone"}
                      </span>
                      {listTime(message.createdAt)}
                    </span>
                    <span className="line-clamp-3 text-[0.88rem] text-(--text-secondary)">
                      {pinnedPreview(message)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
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
