import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { PaperclipIcon as Paperclip } from "@phosphor-icons/react/Paperclip";
import { ShareFatIcon as ShareFat } from "@phosphor-icons/react/ShareFat";
import type { TaskSummary } from "@veolms/contracts";
import { useEffect, useRef } from "react";

import { ElevatedCard } from "../components/ElevatedCard";
import { TimeAgo } from "../components/TimeAgo";
import {
  AssigneeAvatar,
  PriorityIcon,
  QUEUE_PRIORITIES,
} from "../support/inbox/supportQueueCatalog";
import {
  dueLabel,
  TASK_OVERDUE_TONE,
  TaskStatusIcon,
  taskStatusInfo,
} from "./taskCatalog";

/** One task in a list: its state, title, who has it and what is going on. */
export function TaskCard({
  task,
  selected,
  onSelect,
  onReveal,
}: {
  task: TaskSummary;
  selected: boolean;
  onSelect: () => void;
  /** Called with the card when it is the one stepped to (to scroll it in). */
  onReveal: (item: HTMLElement | null) => void;
}) {
  const itemRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) onReveal(itemRef.current);
  }, [selected, onReveal]);
  const priority = QUEUE_PRIORITIES[task.priority];
  return (
    <li ref={itemRef}>
      <ElevatedCard
        as="button"
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className="flex w-full flex-col gap-2 px-4 py-3.5 text-left ring-(--accent) transition-[background-color,box-shadow] ring-inset hover:bg-(--card-surface-hover) aria-[current=true]:ring-2"
      >
        <span className="flex w-full items-start gap-3">
          <span
            className="mt-0.5"
            title={taskStatusInfo(task.status).label}
            role="img"
            aria-label={taskStatusInfo(task.status).label}
          >
            <TaskStatusIcon status={task.status} size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-[0.92rem] leading-snug font-semibold [overflow-wrap:anywhere] text-(--text)">
              {task.title}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-(--muted)">
              <span className="font-mono">#{task.id}</span>
              {task.dueOn ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      task.overdue ? `font-semibold ${TASK_OVERDUE_TONE}` : ""
                    }
                  >
                    {task.overdue ? "Overdue · " : "Due "}
                    {dueLabel(task.dueOn)}
                  </span>
                </>
              ) : null}
              {task.stuck ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-amber-600 [:root[data-theme=dark]_&]:text-amber-300">
                    Stuck in Doing
                  </span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <TimeAgo value={task.lastActivityAt} />
            </span>
          </span>
          {task.priority !== "medium" ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 text-[0.7rem] font-semibold text-(--muted)"
              title={`Priority: ${priority.label}`}
            >
              <PriorityIcon priority={task.priority} size={13} />
              {priority.label}
            </span>
          ) : null}
        </span>
        <span className="flex w-full items-center gap-2.5 text-xs text-(--muted)">
          {task.forwardedBy ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <ShareFat size={13} aria-hidden="true" className="shrink-0" />
              <span className="truncate">
                Forwarded by {task.forwardedBy.name}
              </span>
            </span>
          ) : task.createdBy &&
            task.assignee &&
            task.createdBy.id !== task.assignee.id ? (
            <span className="truncate">From {task.createdBy.name}</span>
          ) : null}
          {task.source.roomTitle ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <ChatsCircle size={13} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{task.source.roomTitle}</span>
            </span>
          ) : null}
          <span className="ml-auto inline-flex shrink-0 items-center gap-2.5">
            {task.attachmentCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <Paperclip size={13} aria-hidden="true" />
                {task.attachmentCount}
              </span>
            ) : null}
            {task.commentCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <ChatCircleDots size={13} aria-hidden="true" />
                {task.commentCount}
              </span>
            ) : null}
            <span
              title={
                task.assignee
                  ? `Assigned to ${task.assignee.name}`
                  : "Nobody has it"
              }
            >
              <AssigneeAvatar person={task.assignee} size={22} />
              <span className="sr-only">
                {task.assignee
                  ? `Assigned to ${task.assignee.name}`
                  : "Nobody has it"}
              </span>
            </span>
          </span>
        </span>
      </ElevatedCard>
    </li>
  );
}
