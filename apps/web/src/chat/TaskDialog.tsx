import { CHAT_TASK_TITLE_MAX_CHARS, type ChatMessage } from "@veolms/contracts";
import { useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { getApiError } from "../lib/api-error";
import { useChatMembers, useChatTask } from "../services/chat";
import { ChatSelect } from "./ChatControls";
import { ChatDialog, pill, quietPill } from "./ChatDialogs";
import { plainPreview } from "./chatFormat";
import { readTask, taskDay } from "./chatTasks";

type Due = "none" | "today" | "tomorrow" | "date";
const DUE_CHIPS: ReadonlyArray<{ id: Due; label: string }> = [
  { id: "none", label: "None" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "date", label: "Pick date" },
];

/**
 * "Make it a task" (a message with no task yet) or "Edit task": a title
 * (the message's text to begin with), who has it and when it is due. All
 * but the title have a default, so making a task is one tap on Create.
 */
export function TaskDialog({
  message,
  viewerId,
  onClose,
  onToast,
}: {
  message: ChatMessage;
  viewerId: string | null;
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  const task = readTask(message.task);
  const members = useChatMembers(message.roomId, "");
  const people = (members.data?.pages ?? []).flatMap((page) => page.members);
  const save = useChatTask();

  const [title, setTitle] = useState(
    task?.title ??
      plainPreview(message.body).slice(0, CHAT_TASK_TITLE_MAX_CHARS),
  );
  // Left alone, the person is the default: the other one in a 2-person
  // chat, else whoever is making the task.
  const [picked, setPicked] = useState<string | undefined>(
    task ? (task.assignee?.id ?? "none") : undefined,
  );
  const other =
    people.length === 2 ? people.find((p) => p.id !== viewerId) : undefined;
  const assignee = picked ?? other?.id ?? viewerId ?? "none";

  const initialDue: Due = !task?.dueOn
    ? "none"
    : task.dueOn === taskDay()
      ? "today"
      : task.dueOn === taskDay(1)
        ? "tomorrow"
        : "date";
  const [due, setDue] = useState<Due>(initialDue);
  const [date, setDate] = useState(task?.dueOn ?? taskDay(1));
  const dueOn =
    due === "none"
      ? null
      : due === "today"
        ? taskDay()
        : due === "tomorrow"
          ? taskDay(1)
          : date;

  // Yourself first, then every other member of the chat by name (in a task
  // chat they are all on the team), then nobody.
  const me = people.find((person) => person.id === viewerId);
  const options: Array<readonly [string, string]> = [
    ...(viewerId
      ? [[viewerId, me ? `Myself (${me.name})` : "Myself"] as const]
      : []),
    ...people
      .filter((person) => person.id !== viewerId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((person) => [person.id, person.name] as const),
    ["none", "Nobody"],
  ];
  // A person not on the first page of members still shows by name.
  if (assignee !== "none" && !options.some(([id]) => id === assignee)) {
    options.push([assignee, task?.assignee?.name ?? "You"]);
  }

  const trimmed = title.trim();
  const submit = () => {
    if (!trimmed || save.isPending) return;
    const fields = {
      title: trimmed,
      assigneeId: assignee === "none" ? null : assignee,
      dueOn,
    };
    save.mutate(
      task
        ? {
            roomId: message.roomId,
            seq: message.seq,
            change: "update",
            task: fields,
          }
        : {
            roomId: message.roomId,
            seq: message.seq,
            change: "make",
            task: fields,
          },
      {
        onSuccess: onClose,
        onError: (error) => onToast(getApiError(error).message),
      },
    );
  };

  return (
    <ChatDialog title={task ? "Edit task" : "Make it a task"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex flex-col gap-4"
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-(--text-secondary)">
            Title
          </span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={CHAT_TASK_TITLE_MAX_CHARS}
            placeholder="What needs doing?"
            className="h-11 rounded-xl border-0 bg-(--chat-input) px-4 text-[0.95rem] text-(--text) outline-none placeholder:text-(--muted) focus-visible:outline-2 focus-visible:outline-(--accent) supports-[-webkit-touch-callout:none]:text-base"
          />
        </label>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-(--text-secondary)">
            Assign to
          </span>
          <ChatSelect
            value={assignee}
            options={options}
            ariaLabel="Assign to"
            onValueChange={setPicked}
            width="w-52"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-(--text-secondary)">
            Due
          </span>
          <FilterChips
            ariaLabel="Due day"
            items={DUE_CHIPS}
            value={due}
            onChange={setDue}
            wrap
          />
          {due === "date" ? (
            <input
              type="date"
              aria-label="Due date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="h-11 rounded-xl border-0 bg-(--chat-input) px-4 text-[0.95rem] text-(--text) outline-none focus-visible:outline-2 focus-visible:outline-(--accent)"
            />
          ) : null}
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" className={quietPill} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={pill}
            disabled={!trimmed || (due === "date" && !date) || save.isPending}
          >
            {task ? "Save" : "Create"}
          </button>
        </div>
      </form>
    </ChatDialog>
  );
}
