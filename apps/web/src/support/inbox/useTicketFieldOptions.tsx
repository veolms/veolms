import type {
  SupportPriority,
  SupportTeamMember,
  SupportTicketCategory,
  SupportTicketKind,
  SupportTicketStatus,
} from "@veolms/contracts/support";
import { useMemo } from "react";

import { useAuthStore } from "../../store/auth.store";
import {
  FEEDBACK_CATEGORY_ORDER,
  FEEDBACK_STATUS_ORDER,
  PROBLEM_CATEGORY_ORDER,
  PROBLEM_STATUS_ORDER,
  SUPPORT_CATEGORIES,
  SUPPORT_STATUSES,
} from "../supportCatalog";
import type { PickerOption } from "./PropertyPicker";
import {
  AssigneeAvatar,
  NO_PRIORITY,
  NoAssigneeIcon,
  PRIORITY_ORDER,
  PriorityIcon,
  QUEUE_PRIORITIES,
  QUEUE_STATUSES,
  StatusIcon,
} from "./supportQueueCatalog";

export const UNASSIGNED = "none";

export interface TicketFieldOptions {
  status: PickerOption<SupportTicketStatus>[];
  assignee: PickerOption<string>[];
  priority: PickerOption<SupportPriority | typeof NO_PRIORITY>[];
  category: PickerOption<SupportTicketCategory>[];
}

export function CategoryIcon({
  category,
  size = 17,
}: {
  category: SupportTicketCategory;
  size?: number;
}) {
  const { icon: Glyph, color } = SUPPORT_CATEGORIES[category];
  return (
    <Glyph
      size={size}
      weight="duotone"
      aria-hidden="true"
      className="shrink-0"
      style={{ color }}
    />
  );
}

/** What each field can be set to: the same in a row and in the open report. */
export function useTicketFieldOptions(
  kind: SupportTicketKind,
  members: readonly SupportTeamMember[] | undefined,
): TicketFieldOptions {
  const viewerId = useAuthStore((state) => state.user?.id);
  return useMemo(() => {
    const isProblem = kind === "problem";
    return {
      status: (isProblem ? PROBLEM_STATUS_ORDER : FEEDBACK_STATUS_ORDER).map(
        (status, index) => ({
          value: status,
          label: SUPPORT_STATUSES[status].staffLabel,
          description: QUEUE_STATUSES[status].description,
          icon: <StatusIcon status={status} size={17} />,
          shortcut: String(index + 1),
        }),
      ),
      assignee: [
        {
          value: UNASSIGNED,
          label: "Not assigned",
          icon: <NoAssigneeIcon size={22} />,
          shortcut: "0",
        },
        ...(members ?? []).map((member) => ({
          value: member.id,
          label: member.name,
          note: member.id === viewerId ? "(you)" : undefined,
          description: `${member.roleLabel} · ${isProblem ? `${member.openReports} open` : `${member.openFeedback} feedback`}`,
          icon: <AssigneeAvatar person={member} size={22} />,
          group: member.id === viewerId ? undefined : "Team",
        })),
      ],
      priority: PRIORITY_ORDER.map((priority, index) => ({
        value: priority,
        label: QUEUE_PRIORITIES[priority].label,
        icon: (
          <PriorityIcon
            priority={priority === NO_PRIORITY ? null : priority}
            size={17}
          />
        ),
        shortcut: String(index),
      })),
      category: (isProblem
        ? PROBLEM_CATEGORY_ORDER
        : FEEDBACK_CATEGORY_ORDER
      ).map((category) => ({
        value: category,
        label: SUPPORT_CATEGORIES[category].label,
        icon: <CategoryIcon category={category} />,
      })),
    };
  }, [kind, members, viewerId]);
}
