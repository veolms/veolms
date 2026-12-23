import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import {
  TASK_TITLE_MAX_CHARS,
  type ChatMessage,
  type TaskPriority,
} from "@veolms/contracts";
import { useState } from "react";

import { plainPreview } from "../chat/chatFormat";
import { FilterChips } from "../components/FilterChips";
import { useCreateTaskFromMessage, useTaskTeam } from "../services/tasks";
import { useAuthStore } from "../store/auth.store";
import { QUEUE_PRIORITIES } from "../support/inbox/supportQueueCatalog";
import { SupportSelect } from "../support/SupportSelect";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { dayFromToday } from "./taskCatalog";
import { TaskDialog } from "./TaskDialog";
import {
  taskFieldClasses,
  taskLabelClasses,
  taskQuietClasses,
  taskSendClasses,
} from "./taskStyles";

type Due = "none" | "today" | "tomorrow" | "date";
const DUE_CHIPS: ReadonlyArray<{ id: Due; label: string }> = [
  { id: "none", label: "None" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "date", label: "Pick a date" },
];
const PRIORITIES: readonly TaskPriority[] = ["urgent", "high", "medium", "low"];
const DEFAULT = "default";
const NOBODY = "none";

/**
 * "Make it a task" on a chat message: a title (the message's text to begin
 * with), who has it, how urgent and when it is due. The message's text and
 * files come with the task, whatever they are (a video too). Everything but
 * the title has a default, so it is one tap on Create.
 */
export function MessageTaskDialog({
  message,
  isDirect,
  onClose,
  onToast,
}: {
  message: ChatMessage;
  /** A private chat: the task goes to the other person unless chosen. */
  isDirect: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  const viewerId = useAuthStore((state) => state.user?.id) ?? null;
  const team = useTaskTeam();
  const create = useCreateTaskFromMessage();
  const [title, setTitle] = useState(
    plainPreview(message.body).slice(0, TASK_TITLE_MAX_CHARS),
  );
  const [assignee, setAssignee] = useState(DEFAULT);
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [due, setDue] = useState<Due>("none");
  const [date, setDate] = useState(dayFromToday(1));
  const dueOn =
    due === "none"
      ? null
      : due === "today"
        ? dayFromToday()
        : due === "tomorrow"
          ? dayFromToday(1)
          : date;

  const options: Array<readonly [string, string]> = [
    [DEFAULT, isDirect ? "The other person" : "Myself"],
    ...(viewerId && isDirect ? ([[viewerId, "Myself"]] as const) : []),
    ...(team.data?.people ?? [])
      .filter((person) => person.id !== viewerId)
      .map((person) => [person.id, person.name] as const),
    [NOBODY, "Nobody yet"],
  ];

  const trimmed = title.trim();
  const canCreate =
    Boolean(trimmed) && !create.isPending && (due !== "date" || Boolean(date));
  const submit = () => {
    if (!canCreate) return;
    create.mutate(
      {
        roomId: message.roomId,
        seq: message.seq,
        title: trimmed,
        ...(assignee === DEFAULT
          ? {}
          : { assigneeId: assignee === NOBODY ? null : assignee }),
        dueOn,
        priority,
      },
      {
        onSuccess: onClose,
        onError: (error) => onToast(error.message),
      },
    );
  };

  return (
    <TaskDialog title="Make it a task" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex flex-col gap-4"
      >
        <label className="flex flex-col gap-1.5">
          <span className={taskLabelClasses}>Title</span>
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={TASK_TITLE_MAX_CHARS}
            placeholder="What needs doing?"
            className={taskFieldClasses}
          />
        </label>
        <p className="m-0 text-xs text-(--muted)">
          The message and its files come with the task.
        </p>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <div className="flex flex-col gap-1.5">
            <span className={taskLabelClasses}>Assign to</span>
            <SupportSelect
              value={assignee}
              onValueChange={setAssignee}
              ariaLabel="Assign to"
              options={options}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className={taskLabelClasses}>Priority</span>
            <SupportSelect
              value={priority}
              onValueChange={setPriority}
              ariaLabel="Priority"
              options={PRIORITIES.map(
                (value) => [value, QUEUE_PRIORITIES[value].label] as const,
              )}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={taskLabelClasses}>Due</span>
          <FilterChips
            ariaLabel="Due day"
            items={DUE_CHIPS}
            value={due}
            onChange={setDue}
            wrap
          />
          {due === "date" ? (
            <ThemedDateTimePicker
              dateOnly
              ariaLabel="Due date"
              value={date}
              min={dayFromToday()}
              onChange={setDate}
            />
          ) : null}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className={taskQuietClasses} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={taskSendClasses}
            disabled={!canCreate}
          >
            <Check size={17} weight="bold" aria-hidden="true" />
            {create.isPending ? "Creating…" : "Create task"}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}
