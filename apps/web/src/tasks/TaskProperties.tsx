import { ShareFatIcon as ShareFat } from "@phosphor-icons/react/ShareFat";
import type {
  TaskDetailResponse,
  TaskPriority,
  TaskStatus,
} from "@veolms/contracts";
import { useState, type ReactNode } from "react";

import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { useUpdateTask, useTaskTeam } from "../services/tasks";
import { useAuthStore } from "../store/auth.store";
import {
  PropertyPicker,
  type PickerOption,
} from "../support/inbox/PropertyPicker";
import {
  AssigneeAvatar,
  NoAssigneeIcon,
  PriorityIcon,
  QUEUE_PRIORITIES,
} from "../support/inbox/supportQueueCatalog";
import {
  dayFromToday,
  dueLabel,
  TASK_OVERDUE_TONE,
  TASK_STATUS_ORDER,
  TASK_STATUSES,
  TaskStatusIcon,
} from "./taskCatalog";
import { taskQuietClasses } from "./taskStyles";

type Field = "status" | "assignee" | "priority";
const PRIORITIES: readonly TaskPriority[] = ["urgent", "high", "medium", "low"];
const NOBODY = "none";

/**
 * The task's Properties, one row per field: Status, Assignee (managers
 * choose anyone; everyone else forwards), Priority and Due day.
 */
export function TaskProperties({
  detail,
  onForward,
}: {
  detail: TaskDetailResponse;
  onForward: () => void;
}) {
  const { task, canChange, canManage, canForward } = detail;
  const update = useUpdateTask(task.id);
  const team = useTaskTeam(canManage);
  const viewerId = useAuthStore((state) => state.user?.id);
  const [openField, setOpenField] = useState<Field | null>(null);
  const pickerProps = (field: Field, allowed: boolean) => ({
    open: openField === field,
    onOpenChange: (next: boolean) => setOpenField(next ? field : null),
    disabled: !allowed || update.isPending,
  });

  const statusOptions: PickerOption<TaskStatus>[] = TASK_STATUS_ORDER.map(
    (status, index) => ({
      value: status,
      label: TASK_STATUSES[status].label,
      description: TASK_STATUSES[status].description,
      icon: <TaskStatusIcon status={status} size={17} />,
      shortcut: String(index + 1),
    }),
  );
  const assigneeOptions: PickerOption<string>[] = [
    {
      value: NOBODY,
      label: "Nobody",
      icon: <NoAssigneeIcon size={22} />,
      shortcut: "0",
    },
    ...(team.data?.people ?? []).map((person) => ({
      value: person.id,
      label: person.name,
      note: person.id === viewerId ? "(you)" : undefined,
      icon: <AssigneeAvatar person={person} size={22} />,
    })),
  ];
  const priorityOptions: PickerOption<TaskPriority>[] = PRIORITIES.map(
    (priority, index) => ({
      value: priority,
      label: QUEUE_PRIORITIES[priority].label,
      icon: <PriorityIcon priority={priority} size={17} />,
      shortcut: String(index + 1),
    }),
  );

  return (
    <section
      aria-label="Properties"
      className="rounded-2xl bg-(--surface-strong) px-2 py-1.5"
    >
      <dl className="m-0 grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-y-0.5">
        <Row label="Status">
          <PropertyPicker
            label="Status"
            value={task.status}
            options={statusOptions}
            onSelect={(status) => update.mutate({ status })}
            searchPlaceholder="Change status…"
            trigger={
              <>
                <TaskStatusIcon status={task.status} />
                <span className="truncate">
                  {TASK_STATUSES[task.status].label}
                </span>
              </>
            }
            footer="Moving it to Done tells the people who gave it."
            {...pickerProps("status", canChange)}
          />
        </Row>
        <Row label="Assignee">
          <div className="flex items-center gap-1.5">
            {canManage ? (
              <PropertyPicker
                label="Assignee"
                value={task.assignee?.id ?? NOBODY}
                options={assigneeOptions}
                onSelect={(id) =>
                  update.mutate({ assigneeId: id === NOBODY ? null : id })
                }
                searchPlaceholder="Give to…"
                trigger={<AssigneeLabel task={task} viewerId={viewerId} />}
                {...pickerProps("assignee", true)}
              />
            ) : (
              <div className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-2 text-sm font-semibold">
                <AssigneeLabel task={task} viewerId={viewerId} />
              </div>
            )}
            {canForward ? (
              <button
                type="button"
                onClick={onForward}
                aria-label="Forward"
                title="Forward"
                className={`${taskQuietClasses} h-8! w-8 justify-center px-0!`}
              >
                <ShareFat size={14} weight="bold" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </Row>
        <Row label="Priority">
          <PropertyPicker
            label="Priority"
            value={task.priority}
            options={priorityOptions}
            onSelect={(priority) => update.mutate({ priority })}
            searchPlaceholder="Set priority…"
            trigger={
              <>
                <PriorityIcon priority={task.priority} />
                <span className="truncate">
                  {QUEUE_PRIORITIES[task.priority].label}
                </span>
              </>
            }
            {...pickerProps("priority", canChange)}
          />
        </Row>
        <Row label="Due">
          <div className="flex min-h-9 items-center gap-2 px-2">
            <div className="w-52 shrink-0">
              <ThemedDateTimePicker
                dateOnly
                ariaLabel="Due date"
                placeholder="No due date"
                value={task.dueOn ?? ""}
                min={dayFromToday()}
                disabled={!canChange || update.isPending}
                onChange={(dueOn) => update.mutate({ dueOn: dueOn || null })}
                triggerClassName="min-h-8 border-transparent bg-transparent text-sm font-semibold hover:bg-(--hover)"
              />
            </div>
            {/* The picker already says the day: only what it does not is added. */}
            {task.dueOn &&
            (task.overdue || dueLabel(task.dueOn) === "Today") ? (
              <span
                className={`text-xs whitespace-nowrap ${task.overdue ? `font-semibold ${TASK_OVERDUE_TONE}` : "text-(--muted)"}`}
              >
                {task.overdue ? "Overdue" : "Today"}
              </span>
            ) : null}
          </div>
        </Row>
      </dl>
      {task.forwardedBy ? (
        <p className="m-0 px-2 pt-1 pb-1.5 text-xs text-(--muted)">
          Forwarded by {task.forwardedBy.name}
        </p>
      ) : null}
      {update.error ? (
        <p role="alert" className="m-0 px-2 pb-1.5 text-xs text-rose-500">
          {update.error.message}
        </p>
      ) : null}
    </section>
  );
}

function AssigneeLabel({
  task,
  viewerId,
}: {
  task: TaskDetailResponse["task"];
  viewerId: string | undefined;
}) {
  return (
    <>
      <AssigneeAvatar person={task.assignee} size={20} />
      <span className="truncate">
        {task.assignee ? task.assignee.name : "Nobody"}
        {task.assignee && task.assignee.id === viewerId ? (
          <span className="ml-1 font-normal text-(--muted)">(you)</span>
        ) : null}
      </span>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="px-2 text-[0.8rem] text-(--muted)">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </div>
  );
}
