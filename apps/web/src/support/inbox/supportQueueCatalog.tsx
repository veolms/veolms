import { CellSignalHighIcon as CellSignalHigh } from "@phosphor-icons/react/CellSignalHigh";
import { CellSignalLowIcon as CellSignalLow } from "@phosphor-icons/react/CellSignalLow";
import { CellSignalMediumIcon as CellSignalMedium } from "@phosphor-icons/react/CellSignalMedium";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import type { Icon } from "@phosphor-icons/react";
import type {
  SupportPerson,
  SupportPriority,
  SupportTicketStatus,
} from "@veolms/contracts/support";

import { DiscussionAvatar } from "../../learning/DiscussionAvatar";

/**
 * How the team's queue draws a status and a priority, the same on a card's
 * badge, a filter chip, the picker and the Activity log.
 */
export interface QueueStatusInfo {
  icon: Icon;
  weight: "regular" | "fill" | "bold";
  /** The icon's colour. */
  tone: string;
  /** One line in the picker: what the status means. */
  description: string;
}

export const QUEUE_STATUSES: Record<SupportTicketStatus, QueueStatusInfo> = {
  open: {
    icon: Circle,
    weight: "bold",
    tone: "text-(--text)",
    description: "Needs a reply from us",
  },
  in_progress: {
    icon: CircleHalf,
    weight: "fill",
    tone: "text-amber-500 [:root[data-theme=dark]_&]:text-amber-300",
    description: "We are working on it",
  },
  waiting: {
    icon: Clock,
    weight: "bold",
    tone: "text-violet-500 [:root[data-theme=dark]_&]:text-violet-300",
    description: "We replied, now it is their turn",
  },
  resolved: {
    icon: CheckCircle,
    weight: "fill",
    tone: "text-emerald-500 [:root[data-theme=dark]_&]:text-emerald-300",
    description: "Fixed or answered",
  },
  new: {
    icon: Circle,
    weight: "bold",
    tone: "text-(--text)",
    description: "The team has not read it yet",
  },
  reviewed: {
    icon: Eye,
    weight: "bold",
    tone: "text-violet-500 [:root[data-theme=dark]_&]:text-violet-300",
    description: "The team has read it",
  },
  planned: {
    icon: CheckCircle,
    weight: "fill",
    tone: "text-emerald-500 [:root[data-theme=dark]_&]:text-emerald-300",
    description: "We will make this",
  },
};

export function StatusIcon({
  status,
  size = 15,
}: {
  status: SupportTicketStatus;
  size?: number;
}) {
  const info = QUEUE_STATUSES[status];
  const StatusGlyph = info.icon;
  return (
    <StatusGlyph
      size={size}
      weight={info.weight}
      aria-hidden="true"
      className={`shrink-0 ${info.tone}`}
    />
  );
}

export interface QueuePriorityInfo {
  label: string;
  icon: Icon;
  tone: string;
}

export const NO_PRIORITY = "none" as const;

export const QUEUE_PRIORITIES: Record<
  SupportPriority | typeof NO_PRIORITY,
  QueuePriorityInfo
> = {
  none: { label: "No priority", icon: Minus, tone: "text-(--muted)" },
  low: { label: "Low", icon: CellSignalLow, tone: "text-(--text-secondary)" },
  medium: {
    label: "Medium",
    icon: CellSignalMedium,
    tone: "text-(--text-secondary)",
  },
  high: {
    label: "High",
    icon: CellSignalHigh,
    tone: "text-amber-500 [:root[data-theme=dark]_&]:text-amber-300",
  },
  urgent: {
    label: "Urgent",
    icon: Warning,
    tone: "text-rose-500 [:root[data-theme=dark]_&]:text-rose-300",
  },
};

export const PRIORITY_ORDER = [
  NO_PRIORITY,
  "low",
  "medium",
  "high",
  "urgent",
] as const;

export function PriorityIcon({
  priority,
  size = 15,
}: {
  priority: SupportPriority | null;
  size?: number;
}) {
  const info = QUEUE_PRIORITIES[priority ?? NO_PRIORITY];
  const PriorityGlyph = info.icon;
  return (
    <PriorityGlyph
      size={size}
      weight={priority === "urgent" ? "fill" : "bold"}
      aria-hidden="true"
      className={`shrink-0 ${info.tone}`}
    />
  );
}

/** On a tinted box that has this, the grey words inside stay easy to read. */
export const clearMutedClasses =
  "[--clear-muted:color-mix(in_srgb,var(--muted)_80%,var(--text))] *:[--muted:var(--clear-muted)]";

/** First letters of a name, for an avatar without a picture. */
function initials(name: string): string {
  return (
    name
      .split(/\s+/u)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

/**
 * Who works on a ticket: their picture, or a soft grey circle with a "+person"
 * when nobody does.
 */
export function AssigneeAvatar({
  person,
  size = 22,
}: {
  /** Tasks use it too: only the name and picture are read. */
  person: Pick<SupportPerson, "name" | "avatarUrl"> | null;
  size?: number;
}) {
  if (!person) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)] text-(--text-secondary)"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <UserPlus size={Math.round(size * 0.55)} weight="bold" />
      </span>
    );
  }
  if (person.avatarUrl) {
    return (
      <span className="block shrink-0" style={{ width: size, height: size }}>
        <DiscussionAvatar
          src={person.avatarUrl}
          className="size-full"
          width={size}
          height={size}
        />
      </span>
    );
  }
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-(--accent)/20 font-bold text-[color-mix(in_srgb,var(--accent-ink,var(--accent))_75%,var(--text))]"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
      aria-hidden="true"
    >
      {initials(person.name)}
    </span>
  );
}
