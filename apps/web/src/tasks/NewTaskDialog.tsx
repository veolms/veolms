import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { TASK_TITLE_MAX_CHARS, type TaskPriority } from "@veolms/contracts";
import { useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { useAuthStore } from "../store/auth.store";
import { useCreateTask, tasksService, useTaskTeam } from "../services/tasks";
import { QUEUE_PRIORITIES } from "../support/inbox/supportQueueCatalog";
import { SupportComposer } from "../support/SupportComposer";
import { SupportSelect } from "../support/SupportSelect";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { useSupportDraft } from "../support/useSupportDraft";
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
const NOBODY = "none";
const PRIORITIES: readonly TaskPriority[] = ["urgent", "high", "medium", "low"];

/** Make a task: a title, what it is about (with files), who has it, when it is due. */
export function NewTaskDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (taskId: string) => void;
}) {
  const viewerId = useAuthStore((state) => state.user?.id) ?? null;
  const team = useTaskTeam();
  const create = useCreateTask();
  const draft = useSupportDraft("", tasksService.uploadAttachment);
  const [title, setTitle] = useState("");
  // Left alone, the maker has it.
  const [picked, setPicked] = useState<string | undefined>();
  const assignee = picked ?? viewerId ?? NOBODY;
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

  const people = team.data?.people ?? [];
  const options: Array<readonly [string, string]> = [
    ...(viewerId ? ([[viewerId, "Myself"]] as const) : []),
    ...people
      .filter((person) => person.id !== viewerId)
      .map((person) => [person.id, person.name] as const),
    [NOBODY, "Nobody yet"],
  ];

  const trimmed = title.trim();
  const canSend =
    Boolean(trimmed) &&
    !draft.uploading &&
    !draft.failed &&
    !create.isPending &&
    (due !== "date" || Boolean(date));
  const submit = () => {
    if (!canSend) return;
    create.mutate(
      {
        title: trimmed,
        ...(draft.hasText ? { description: draft.draft.markdown } : {}),
        assigneeId: assignee === NOBODY ? null : assignee,
        dueOn,
        priority,
        ...(draft.attachmentIds.length
          ? { attachmentIds: draft.attachmentIds }
          : {}),
      },
      { onSuccess: (created) => onCreated(created.task.id) },
    );
  };

  return (
    <TaskDialog title="New task" onClose={onClose}>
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
        <div className="flex flex-col gap-1.5">
          <span className={taskLabelClasses}>Details and files</span>
          <SupportComposer
            state={draft}
            documentId="task-new"
            label="Task details"
            placeholder="Add what is needed, a link, a screenshot or a video…"
            minHeightClassName="min-h-28"
          />
        </div>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <div className="flex flex-col gap-1.5">
            <span className={taskLabelClasses}>Assign to</span>
            <SupportSelect
              value={assignee}
              onValueChange={setPicked}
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
        {create.error ? (
          <p role="alert" className="m-0 text-xs font-medium text-rose-500">
            {create.error.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={taskQuietClasses} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={taskSendClasses} disabled={!canSend}>
            <PaperPlaneRight size={17} weight="fill" aria-hidden="true" />
            {create.isPending ? "Creating…" : "Create task"}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}
