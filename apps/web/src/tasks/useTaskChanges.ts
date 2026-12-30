import type {
  TaskSummary,
  TaskUpdateRequest,
  TaskDetailResponse,
} from "@veolms/contracts";
import { useCallback, useEffect, useState } from "react";

import {
  useForwardTask,
  useTaskSaving,
  useUpdateAnyTask,
} from "../services/tasks";
import { useCapabilities } from "../services/authorization";
import { useAuthStore } from "../store/auth.store";
import { dueLabel, TASK_PRIORITIES, TASK_STATUSES } from "./taskCatalog";
import { focusRowIfLost } from "./useListKeyboard";

export interface TaskNotice {
  text: string;
  /** Whose Undo it is. */
  taskId?: string;
  undo?: () => void;
}

const firstName = (name: string) => name.split(" ")[0];

/**
 * Changes made from the list or the open task. Only the field changed is sent,
 * so two people working on one task do not undo each other. A task that was
 * finished, or left the list, gets an Undo.
 */
export function useTaskChanges(
  belongs: (task: TaskDetailResponse["task"]) => boolean,
) {
  const viewerId = useAuthStore((state) => state.user?.id);
  const manages = useCapabilities().can("tasks.manage");
  const update = useUpdateAnyTask();
  const forwardTask = useForwardTask();
  const [notice, setNotice] = useState<TaskNotice | null>(null);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => {
      // The keyboard may be on its Undo, which goes with it.
      if (document.activeElement?.closest("[data-task-undo]"))
        focusRowIfLost(notice.taskId);
      setNotice(null);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const say = useCallback((text: string) => setNotice({ text }), []);
  const failed = (error: { message: string }) => say(error.message);

  const told = (
    after: TaskDetailResponse["task"],
    text: string,
    done: boolean,
    undo: (() => Promise<unknown>) | undefined,
  ) => {
    const gone = !belongs(after);
    setNotice({
      text: gone ? `${text}. It left this list.` : text,
      ...(undo && (gone || done)
        ? {
            taskId: after.id,
            undo: () => {
              setNotice(null);
              void undo().catch((error: { message: string }) => {
                failed(error);
                // No row is coming back.
                focusRowIfLost(after.id);
              });
            },
          }
        : {}),
    });
  };

  /** `said` replaces the usual words, as the Mark done button's do. */
  const change = (
    before: { id: string },
    body: TaskUpdateRequest,
    said?: string,
  ) => {
    const send = (next: TaskUpdateRequest) =>
      update.mutateAsync({ taskId: before.id, body: next });
    send(body).then(({ task, change: saved }) => {
      const text = body.status
        ? `Moved to ${TASK_STATUSES[body.status].label}`
        : body.priority
          ? `Priority: ${TASK_PRIORITIES[body.priority].label}`
          : body.dueOn !== undefined
            ? body.dueOn
              ? `Due ${dueLabel(body.dueOn).replace(/^(Today|Tomorrow|Yesterday)$/u, (word) => word.toLowerCase())}`
              : "No due day"
            : body.assigneeId !== undefined
              ? task.assignee
                ? `Given to ${task.assignee.id === viewerId ? "you" : firstName(task.assignee.name)}`
                : "Nobody has it now"
              : "Saved";
      told(
        task,
        said ?? text,
        body.status === "done",
        saved && (() => send({ ...saved.before, undoes: saved.id })),
      );
    }, failed);
  };

  /** Rejects when the server refuses: the Forward window shows why. */
  const forward = async (
    before: Pick<TaskSummary, "id" | "createdBy">,
    assigneeId: string,
    note: string,
  ) => {
    const { task, change: saved } = await forwardTask.mutateAsync({
      taskId: before.id,
      assigneeId,
      ...(note ? { note } : {}),
    });
    // The server says who really had it.
    const previous = saved?.before.assigneeId ?? null;
    const undoes = saved?.id;
    // Giving it back takes a task manager, or its maker forwarding it again.
    const undo = !undoes
      ? undefined
      : manages
        ? () =>
            update.mutateAsync({
              taskId: before.id,
              body: { assigneeId: previous, undoes },
            })
        : previous && before.createdBy?.id === viewerId
          ? () =>
              forwardTask.mutateAsync({
                taskId: before.id,
                assigneeId: previous,
                undoes,
              })
          : undefined;
    told(
      task,
      `Forwarded to ${task.assignee ? firstName(task.assignee.name) : "them"}`,
      false,
      undo,
    );
  };

  const saving = useTaskSaving(notice?.taskId);
  return {
    change,
    forward,
    notice: notice && { ...notice, saving: Boolean(notice.taskId) && saving },
    say,
  };
}

export type TaskChanges = ReturnType<typeof useTaskChanges>;
