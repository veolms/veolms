import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_CHARS,
  type TaskDetailResponse,
  type TaskPriority,
  type TaskUpdateRequest,
} from "@veolms/contracts";
import { useState } from "react";

import { LoadError } from "../components/LoadError";
import { useTask, useTaskTeam, useUpdateTask } from "../services/tasks";
import { useAuthStore } from "../store/auth.store";
import { QUEUE_PRIORITIES } from "../support/inbox/supportQueueCatalog";
import { SupportSelect } from "../support/SupportSelect";
import { DueField } from "./DueField";
import { TaskDialog } from "./TaskDialog";
import {
  taskFieldClasses,
  taskLabelClasses,
  taskQuietClasses,
  taskSendClasses,
} from "./taskStyles";

const PRIORITIES: readonly TaskPriority[] = ["urgent", "high", "medium", "low"];
const NOBODY = "none";

export interface TaskEditDialogProps {
  taskId: string;
  onClose: () => void;
  onSaved: () => void;
}

/** "Edit task" on a chat message's task, without leaving the chat. */
export function TaskEditDialog({
  taskId,
  onClose,
  onSaved,
}: TaskEditDialogProps) {
  const task = useTask(taskId);
  return (
    <TaskDialog title={`Edit task #${taskId}`} onClose={onClose}>
      {task.isPending ? (
        <div className="flex flex-col gap-4" role="status">
          <span className="sr-only">Loading the task</span>
          <span className="block h-11 rounded-xl bg-(--surface-strong)" />
          <span className="block h-28 rounded-xl bg-(--surface-strong)" />
          <span className="block h-11 rounded-xl bg-(--surface-strong)" />
        </div>
      ) : !task.data ? (
        <LoadError
          subject="this task"
          error={task.error}
          retrying={task.isFetching}
          onRetry={() => void task.refetch()}
        />
      ) : !task.data.canChange ? (
        <p className="m-0 text-sm text-(--muted)">
          Only the person who made this task, the person who has it, or a task
          manager can edit it.
        </p>
      ) : (
        <TaskEditForm detail={task.data} onClose={onClose} onSaved={onSaved} />
      )}
    </TaskDialog>
  );
}

function TaskEditForm({
  detail,
  onClose,
  onSaved,
}: {
  detail: TaskDetailResponse;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { task, canManage } = detail;
  const viewerId = useAuthStore((state) => state.user?.id);
  const team = useTaskTeam(canManage);
  const update = useUpdateTask(task.id);
  // Only what is changed here: the rest follows the server, so saving never
  // puts back what someone else changed meanwhile.
  const [edits, setEdits] = useState<TaskUpdateRequest>({});
  const edit = (change: TaskUpdateRequest) =>
    setEdits((current) => ({ ...current, ...change }));

  const title = edits.title ?? task.title;
  const description = edits.description ?? detail.description;
  const priority = edits.priority ?? task.priority;
  const dueOn = edits.dueOn === undefined ? task.dueOn : edits.dueOn;
  const hadId = task.assignee?.id ?? null;
  const assigneeId = edits.assigneeId === undefined ? hadId : edits.assigneeId;

  const trimmed = title.trim();
  const changes: TaskUpdateRequest = {
    ...(trimmed !== task.title ? { title: trimmed } : {}),
    ...(description !== detail.description ? { description } : {}),
    ...(priority !== task.priority ? { priority } : {}),
    ...(dueOn !== task.dueOn ? { dueOn } : {}),
    ...(assigneeId !== hadId ? { assigneeId } : {}),
  };
  const canSave =
    Boolean(trimmed) && Object.keys(changes).length > 0 && !update.isPending;

  const people = team.data?.people ?? [];
  const options: Array<readonly [string, string]> = [
    [NOBODY, "Nobody"],
    // Whoever has it is a choice even before the team is loaded.
    ...(task.assignee && !people.some((person) => person.id === hadId)
      ? ([[task.assignee.id, task.assignee.name]] as const)
      : []),
    ...people.map(
      (person) =>
        [
          person.id,
          person.id === viewerId ? `${person.name} (you)` : person.name,
        ] as const,
    ),
  ];

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        update.mutate(changes, {
          onSuccess: () => {
            onClose();
            onSaved();
          },
        });
      }}
      className="flex flex-col gap-4"
    >
      <label className="flex flex-col gap-1.5">
        <span className={taskLabelClasses}>Title</span>
        <input
          autoFocus
          value={title}
          onChange={(event) => edit({ title: event.target.value })}
          maxLength={TASK_TITLE_MAX_CHARS}
          placeholder="What needs doing?"
          className={taskFieldClasses}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className={taskLabelClasses}>Details</span>
        <textarea
          value={description}
          onChange={(event) => edit({ description: event.target.value })}
          maxLength={TASK_DESCRIPTION_MAX_LENGTH}
          rows={4}
          placeholder="Anything they should know"
          className={`${taskFieldClasses} h-auto min-h-24 py-2.5`}
        />
      </label>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <div className="flex flex-col gap-1.5">
          <span className={taskLabelClasses}>Assign to</span>
          {canManage ? (
            <SupportSelect
              value={assigneeId ?? NOBODY}
              onValueChange={(id) =>
                edit({ assigneeId: id === NOBODY ? null : id })
              }
              ariaLabel="Assign to"
              options={options}
            />
          ) : (
            <p className="m-0 text-sm text-(--text)">
              {task.assignee?.name ?? "Nobody"}
              <span className="block text-xs text-(--muted)">
                Use Forward task to give it to someone else.
              </span>
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={taskLabelClasses}>Priority</span>
          <SupportSelect
            value={priority}
            onValueChange={(next) => edit({ priority: next })}
            ariaLabel="Priority"
            options={PRIORITIES.map(
              (value) => [value, QUEUE_PRIORITIES[value].label] as const,
            )}
          />
        </div>
      </div>
      <DueField value={dueOn} onChange={(day) => edit({ dueOn: day })} />
      {update.error ? (
        <p role="alert" className="m-0 text-xs font-medium text-rose-500">
          {update.error.message}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" className={taskQuietClasses} onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className={taskSendClasses} disabled={!canSave}>
          {update.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
