import { ArrowBendUpRightIcon as ArrowBendUpRight } from "@phosphor-icons/react/ArrowBendUpRight";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import {
  CHAT_TASK_STUCK_DAYS,
  CHAT_TASK_TITLE_MAX_CHARS,
  type ChatPerson,
  type ChatTaskEvent,
  type ChatTaskStatus,
} from "@veolms/contracts";
import { useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { TimeAgo } from "../components/TimeAgo";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import { usePatchChatTask, useTaskDetail } from "../services/chat";
import { ChatAvatar } from "./ChatAvatar";
import { ListPanelHeader } from "./ChatControls";
import { dueLabel, TASK_STATUSES } from "./chatTasks";
import { ForwardTaskDialog } from "./ForwardTaskDialog";
import { pill, quietPill } from "./ChatDialogs";

/** One line of the timeline, in words. */
function eventText(event: ChatTaskEvent): string {
  const who = event.actor?.name ?? "Someone";
  switch (event.kind) {
    case "created":
      return `${who} made the task`;
    case "assigned":
      return event.to
        ? `${who} gave it to ${event.to}`
        : `${who} took it off ${event.from ?? "its assignee"}`;
    case "status":
      return `${who} moved it from ${event.from ?? "-"} to ${event.to ?? "-"}`;
    case "title":
      return `${who} renamed it to '${event.to ?? ""}'`;
    case "due":
      return event.to
        ? `${who} set the due day to ${dueLabel(event.to)}`
        : `${who} removed the due day`;
    case "forwarded":
      return `${who} forwarded it${event.from ? ` from ${event.from}` : ""} to ${event.to ?? "someone"}`;
  }
}

function PersonLine({
  label,
  person,
}: {
  label: string;
  person: ChatPerson | null;
}) {
  if (!person) return null;
  return (
    <div className="flex items-center justify-between gap-3 text-[0.86rem]">
      <span className="text-(--muted)">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-(--text)">
        <ChatAvatar name={person.name} url={person.avatarUrl} size="xs" />
        <span className="truncate">{person.name}</span>
      </span>
    </div>
  );
}

/**
 * One task on its own page: title, status, who has it, who gave or
 * forwarded it, the message it came from and a short timeline. The person
 * who has it, made it, or a task admin can change it and forward it; anyone
 * who gave it away can still follow it here.
 */
export function TaskPage({
  taskId,
  viewerId,
  onBack,
  onToast,
  onOpenChat,
}: {
  taskId: string;
  viewerId: string | null;
  onBack: () => void;
  onToast: (message: string) => void;
  onOpenChat: (roomId: string, seq: number) => void;
}) {
  const detail = useTaskDetail(taskId);
  const patch = usePatchChatTask();
  const [forwarding, setForwarding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const data = detail.data;
  const task = data?.task;

  const change = (body: {
    status?: ChatTaskStatus;
    title?: string;
    dueOn?: string | null;
  }) =>
    patch.mutate(
      { taskId, change: body },
      { onError: (error) => onToast(getApiError(error).message) },
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListPanelHeader title="Task" onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {detail.isError ? (
          <p className="m-0 py-10 text-center text-[0.86rem] text-(--muted)">
            {getApiError(detail.error).message}
          </p>
        ) : !data || !task ? (
          <p className="m-0 py-10 text-center text-[0.86rem] text-(--muted)">
            Loading…
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {renaming !== null ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const next = renaming.trim();
                  if (next && next !== task.title) change({ title: next });
                  setRenaming(null);
                }}
              >
                <input
                  autoFocus
                  value={renaming}
                  maxLength={CHAT_TASK_TITLE_MAX_CHARS}
                  onChange={(event) => setRenaming(event.target.value)}
                  aria-label="Task title"
                  className="h-11 rounded-xl border-0 bg-(--chat-input) px-4 text-[0.95rem] text-(--text) outline-none focus-visible:outline-2 focus-visible:outline-(--accent) supports-[-webkit-touch-callout:none]:text-base"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className={quietPill}
                    onClick={() => setRenaming(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className={pill}>
                    Save
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex items-start gap-2">
                <h3
                  className={cn(
                    "m-0 min-w-0 flex-1 text-[1.05rem] leading-snug font-semibold text-(--text)",
                    task.status === "done" && "text-(--muted) line-through",
                  )}
                >
                  {task.title}
                </h3>
                {data.canChange ? (
                  <button
                    type="button"
                    aria-label="Edit title"
                    onClick={() => setRenaming(task.title)}
                    className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:bg-(--chat-hover)"
                  >
                    <PencilSimple size={18} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            )}

            {task.stuck || task.overdue ? (
              <div className="flex flex-wrap gap-2 text-[0.76rem] font-semibold">
                {task.overdue ? (
                  <span className="rounded-full bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] px-2.5 py-0.5 text-(--danger)">
                    Overdue
                  </span>
                ) : null}
                {task.stuck ? (
                  <span className="rounded-full bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] px-2.5 py-0.5 text-(--danger)">
                    Stuck: in Doing {CHAT_TASK_STUCK_DAYS}+ days
                  </span>
                ) : null}
              </div>
            ) : null}

            {data.canChange ? (
              <FilterChips
                ariaLabel="Status"
                value={task.status}
                onChange={(status) => change({ status })}
                items={TASK_STATUSES.map((s) => ({ id: s.id, label: s.label }))}
                wrap
              />
            ) : (
              <p className="m-0 text-[0.86rem] text-(--muted)">
                Status: {TASK_STATUSES.find((s) => s.id === task.status)?.label}{" "}
                <TimeAgo value={task.statusChangedAt} />
              </p>
            )}

            <div className="flex flex-col gap-2 rounded-xl bg-(--chat-input) px-3 py-3">
              <PersonLine label="Has it" person={task.assignee} />
              <PersonLine label="Given by" person={task.assignedBy} />
              <PersonLine label="Forwarded by" person={task.forwardedBy} />
              <div className="flex items-center justify-between gap-3 text-[0.86rem]">
                <span className="text-(--muted)">Due</span>
                {data.canChange ? (
                  <span className="flex items-center gap-2">
                    <input
                      type="date"
                      aria-label="Due date"
                      value={task.dueOn ?? ""}
                      onChange={(event) =>
                        change({ dueOn: event.target.value || null })
                      }
                      className="h-9 rounded-lg border-0 bg-(--chat-panel) px-2 text-[0.85rem] text-(--text) outline-none focus-visible:outline-2 focus-visible:outline-(--accent)"
                    />
                  </span>
                ) : (
                  <span
                    className={cn(
                      "text-(--text)",
                      task.overdue && "font-semibold text-(--danger)",
                    )}
                  >
                    {task.dueOn ? dueLabel(task.dueOn) : "No due day"}
                  </span>
                )}
              </div>
              {task.roomTitle ? (
                <div className="flex items-center justify-between gap-3 text-[0.86rem]">
                  <span className="text-(--muted)">Chat</span>
                  <span className="max-w-48 truncate text-(--text)">
                    {task.roomTitle}
                  </span>
                </div>
              ) : null}
            </div>

            {data.body ? (
              <blockquote className="m-0 rounded-xl border-0 border-l-4 border-solid border-(--accent) bg-[color-mix(in_srgb,var(--text)_6%,transparent)] px-3 py-2 text-[0.88rem] break-words whitespace-pre-wrap text-(--text)">
                {data.body}
                {data.attachmentCount > 0 ? (
                  <span className="mt-1 block text-[0.78rem] text-(--muted)">
                    + {data.attachmentCount} attached file
                    {data.attachmentCount === 1 ? "" : "s"} (open the chat to
                    see them)
                  </span>
                ) : null}
              </blockquote>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {data.canForward ? (
                <button
                  type="button"
                  className={cn(pill, "gap-1.5")}
                  onClick={() => setForwarding(true)}
                >
                  <ArrowBendUpRight size={16} aria-hidden="true" /> Forward
                </button>
              ) : null}
              {task.roomId ? (
                <button
                  type="button"
                  className={cn(quietPill, "gap-1.5")}
                  onClick={() => onOpenChat(task.roomId!, task.seq)}
                >
                  <ChatCircleText size={16} aria-hidden="true" /> Open chat
                </button>
              ) : (
                <p className="m-0 text-[0.78rem] text-(--muted)">
                  This task is in a chat you are not part of.
                </p>
              )}
            </div>

            <section aria-label="Timeline" className="flex flex-col gap-2">
              <h4 className="m-0 text-[0.78rem] font-semibold tracking-wide text-(--muted) uppercase">
                Timeline
              </h4>
              <ol className="m-0 flex list-none flex-col gap-2.5 border-0 border-l-2 border-solid border-(--chat-line) p-0 pl-3">
                {data.events.map((event) => (
                  <li key={event.id} className="text-[0.84rem] text-(--text)">
                    {eventText(event)}
                    <span className="block text-[0.74rem] text-(--muted)">
                      <TimeAgo value={event.at} />
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}
      </div>
      {forwarding && task ? (
        <ForwardTaskDialog
          taskId={taskId}
          title={task.title}
          currentAssigneeId={task.assignee?.id ?? null}
          viewerId={viewerId}
          onClose={() => setForwarding(false)}
          onToast={onToast}
        />
      ) : null}
    </div>
  );
}
