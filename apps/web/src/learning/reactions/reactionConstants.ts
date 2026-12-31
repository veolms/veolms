import type { DiscussionReactionType } from "@veolms/contracts";

export interface ReactionConfig {
  type: DiscussionReactionType;
  label: string;
  colorClass: string;
  badgeColorClass: string;
  emoji: string;
}

export const REACTION_CONFIGS: Record<DiscussionReactionType, ReactionConfig> =
  {
    like: {
      type: "like",
      label: "Like",
      colorClass:
        "text-[color-mix(in_srgb,var(--reaction-like)_56%,var(--text))]",
      badgeColorClass:
        "bg-[color-mix(in_srgb,var(--reaction-like)_16%,transparent)] text-[color-mix(in_srgb,var(--reaction-like)_56%,var(--text))]",
      emoji: "👍",
    },
    celebrate: {
      type: "celebrate",
      label: "Celebrate",
      colorClass:
        "text-[color-mix(in_srgb,var(--reaction-celebrate)_56%,var(--text))]",
      badgeColorClass:
        "bg-[color-mix(in_srgb,var(--reaction-celebrate)_16%,transparent)] text-[color-mix(in_srgb,var(--reaction-celebrate)_56%,var(--text))]",
      emoji: "👏",
    },
    support: {
      type: "support",
      label: "Support",
      colorClass:
        "text-[color-mix(in_srgb,var(--reaction-support)_56%,var(--text))]",
      badgeColorClass:
        "bg-[color-mix(in_srgb,var(--reaction-support)_16%,transparent)] text-[color-mix(in_srgb,var(--reaction-support)_56%,var(--text))]",
      emoji: "🤝",
    },
    love: {
      type: "love",
      label: "Love",
      colorClass:
        "text-[color-mix(in_srgb,var(--reaction-love)_56%,var(--text))]",
      badgeColorClass:
        "bg-[color-mix(in_srgb,var(--reaction-love)_16%,transparent)] text-[color-mix(in_srgb,var(--reaction-love)_56%,var(--text))]",
      emoji: "❤️",
    },
    insightful: {
      type: "insightful",
      label: "Insightful",
      colorClass:
        "text-[color-mix(in_srgb,var(--reaction-insightful)_56%,var(--text))]",
      badgeColorClass:
        "bg-[color-mix(in_srgb,var(--reaction-insightful)_16%,transparent)] text-[color-mix(in_srgb,var(--reaction-insightful)_56%,var(--text))]",
      emoji: "💡",
    },
    funny: {
      type: "funny",
      label: "Funny",
      colorClass:
        "text-[color-mix(in_srgb,var(--reaction-funny)_56%,var(--text))]",
      badgeColorClass:
        "bg-[color-mix(in_srgb,var(--reaction-funny)_16%,transparent)] text-[color-mix(in_srgb,var(--reaction-funny)_56%,var(--text))]",
      emoji: "😂",
    },
  };

export const REACTION_TYPES: DiscussionReactionType[] = [
  "like",
  "celebrate",
  "support",
  "love",
  "insightful",
  "funny",
];

export function getReactionConfig(type?: string | null): ReactionConfig {
  if (type && type in REACTION_CONFIGS) {
    return REACTION_CONFIGS[type as DiscussionReactionType];
  }
  return REACTION_CONFIGS.like;
}
