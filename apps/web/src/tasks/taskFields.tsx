import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { UserIcon as User } from "@phosphor-icons/react/User";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import type { TaskPerson, TaskPriority, TaskStatus } from "@veolms/contracts";

import { StudentAvatar } from "../students/StudentAvatar";
import {
  dayFromToday,
  dueLabel,
  PriorityBars,
  TASK_PRIORITIES,
  TASK_STATUS_ORDER,
  TASK_STATUSES,
  TaskPriorityIcon,
  TaskStatusIcon,
} from "./taskCatalog";
import type { TaskMenuOption } from "./TaskMenu";

/** What each field's menu offers: the same in a row, the open task and New task. */

export const NOBODY = "none";
const PRIORITIES: readonly TaskPriority[] = ["urgent", "high", "medium", "low"];

export const statusMenu = {
  heading: "Where is it now?",
  headingIcon: <CircleHalf size={17} />,
  options: TASK_STATUS_ORDER.map((status): TaskMenuOption<TaskStatus> => ({
    value: status,
    label: TASK_STATUSES[status].label,
    note: TASK_STATUSES[status].description,
    icon: <TaskStatusIcon status={status} size={18} />,
  })),
};

export const priorityMenu = {
  heading: "How urgent is it?",
  headingIcon: <PriorityBars size={17} />,
  options: PRIORITIES.map((priority): TaskMenuOption<TaskPriority> => ({
    value: priority,
    label: TASK_PRIORITIES[priority].label,
    icon: <TaskPriorityIcon priority={priority} size={18} />,
  })),
};

export function PersonFace({
  person,
  size,
}: {
  person: TaskPerson | null;
  size: number;
}) {
  return person ? (
    <StudentAvatar name={person.name} src={person.avatarUrl} size={size} />
  ) : (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full bg-(--surface-strong) text-(--muted)"
      style={{ width: size, height: size }}
    >
      <UserPlus size={Math.round(size * 0.6)} />
    </span>
  );
}

/** "You" for the viewer; their name for anyone else. */
export const called = (
  person: TaskPerson | null,
  viewerId: string | undefined,
) => (!person ? "Nobody" : person.id === viewerId ? "You" : person.name);

export function personMenu(
  team: readonly TaskPerson[],
  viewerId: string | undefined,
) {
  return {
    heading: "Who does this?",
    headingIcon: <User size={17} />,
    options: [
      ...team.map((person): TaskMenuOption<string> => ({
        value: person.id,
        label: person.id === viewerId ? `${person.name} (you)` : person.name,
        icon: <PersonFace person={person} size={24} />,
      })),
      {
        value: NOBODY,
        label: "Nobody",
        icon: <PersonFace person={null} size={24} />,
      },
    ],
  };
}

/** A due day as the menu has it: none, today, tomorrow, or another. */
export function dueMenu(dueOn: string | null) {
  const near = [dayFromToday(), dayFromToday(1)];
  return {
    heading: "When must it be done?",
    headingIcon: <CalendarBlank size={17} />,
    value: dueOn ?? NOBODY,
    options: [
      { value: NOBODY, label: "No due day" },
      { value: near[0]!, label: "Today" },
      { value: near[1]!, label: "Tomorrow" },
      ...(dueOn && !near.includes(dueOn)
        ? [{ value: dueOn, label: dueLabel(dueOn) }]
        : []),
    ] as TaskMenuOption<string>[],
  };
}
