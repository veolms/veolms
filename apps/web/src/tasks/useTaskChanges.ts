import type {
  TaskSummary,
  TaskUpdateRequest,
  TaskDetailResponse,
} from "@veolms/contracts";
import { useCallback, useEffect, useState } from "react";

import { useForwardTask, useUpdateAnyTask } from "../services/tasks";
import { useCapabilities } from "../services/authorization";
import { useAuthStore } from "../store/auth.store";
import { dueLabel, TASK_PRIORITIES, TASK_STATUSES } from "./taskCatalog";

export interface TaskNotice {
  text: string;
  undo?: () => void;
}

/** A task as it was before a change: what Undo needs. */
type Before = Pick<
  TaskSummary,
  | "id"
  | "status"
  | "priority"
  | "dueOn"
  | "assignee"
  | "createdBy"
  | "lastActivityAt"
>;

/** A row can be behind what was just saved. */
const latest = (row: Before, saved?: Before) =>
  saved && saved.lastActivityAt > row.lastActivityAt ? saved : row;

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
    const timer = window.setTimeout(() => setNotice(null), 8000);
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
            undo: () => {
              setNotice(null);
              void undo().catch(failed);
            },
          }
        : {}),
    });
  };

  const change = (before: Before, body: TaskUpdateRequest) => {
    let was = before;
    const send = (
      next: TaskUpdateRequest,
      sending?: (saved?: Before) => void,
    ) => update.mutateAsync({ taskId: before.id, body: next, sending });
    send(body, (saved) => {
      was = latest(before, saved);
    }).then(({ task }) => {
      const back: TaskUpdateRequest = {
        ...(body.status ? { status: was.status } : {}),
        ...(body.priority ? { priority: was.priority } : {}),
        ...(body.dueOn !== undefined ? { dueOn: was.dueOn } : {}),
        ...(body.assigneeId !== undefined
          ? { assigneeId: was.assignee?.id ?? null }
          : {}),
        // Refused if somebody changed the same thing meanwhile.
        ifStill: {
          ...(body.status ? { status: body.status } : {}),
          ...(body.priority ? { priority: body.priority } : {}),
          ...(body.dueOn !== undefined ? { dueOn: body.dueOn } : {}),
          ...(body.assigneeId !== undefined
            ? { assigneeId: body.assigneeId }
            : {}),
        },
      };
      const text = body.status
        ? body.status === "done"
          ? "Done"
          : `Moved to ${TASK_STATUSES[body.status].label}`
        : body.priority
          ? `Priority: ${TASK_PRIORITIES[body.priority].label}`
          : body.dueOn !== undefined
            ? body.dueOn
              ? `Due ${dueLabel(body.dueOn)}`
              : "No due day"
            : body.assigneeId !== undefined
              ? task.assignee
                ? `Given to ${task.assignee.id === viewerId ? "you" : firstName(task.assignee.name)}`
                : "Nobody has it now"
              : "Saved";
      told(task, text, body.status === "done", () => send(back));
    }, failed);
  };

  /** Rejects when the server refuses: the Forward window shows why. */
  const forward = async (before: Before, assigneeId: string, note: string) => {
    let was = before;
    const { task } = await forwardTask.mutateAsync({
      taskId: before.id,
      assigneeId,
      ...(note ? { note } : {}),
      sending: (saved) => {
        was = latest(before, saved);
      },
    });
    const previous = was.assignee?.id;
    const ifStill = { assigneeId };
    // Giving it back takes a task manager, or its maker forwarding it again.
    const undo = manages
      ? () =>
          update.mutateAsync({
            taskId: before.id,
            body: { assigneeId: previous ?? null, ifStill },
          })
      : previous && before.createdBy?.id === viewerId
        ? () =>
            forwardTask.mutateAsync({
              taskId: before.id,
              assigneeId: previous,
              ifStill,
            })
        : undefined;
    told(
      task,
      `Forwarded to ${task.assignee ? firstName(task.assignee.name) : "them"}`,
      false,
      undo,
    );
  };

  return { change, forward, notice, say, pending: update.isPending };
}

export type TaskChanges = ReturnType<typeof useTaskChanges>;
