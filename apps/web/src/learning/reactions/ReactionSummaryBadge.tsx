import React from "react";
import type { DiscussionReactionType } from "@veolms/contracts";
import { ReactionIcon } from "./ReactionIcon";

interface ReactionSummaryBadgeProps {
  topReactions?: DiscussionReactionType[];
  totalCount: number;
  onClick?: () => void;
  className?: string;
}

export function ReactionSummaryBadge({
  topReactions = [],
  totalCount,
  onClick,
  className = "",
}: ReactionSummaryBadgeProps) {
  if (totalCount <= 0) return null;

  // Use top 1-3 reactions or fallback to 'like'
  const displayReactions =
    topReactions.length > 0
      ? topReactions.slice(0, 3)
      : (["like"] as DiscussionReactionType[]);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      aria-label={`View who reacted, ${totalCount} ${
        totalCount === 1 ? "reaction" : "reactions"
      }`}
      title="View who reacted"
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) ${className}`}
    >
      <span className="flex items-center -space-x-1">
        {displayReactions.map((reaction, idx) => (
          <span
            key={`${reaction}-${idx}`}
            className="relative inline-flex rounded-full ring-[1.5px] ring-(--surface)"
            style={{ zIndex: displayReactions.length - idx }}
          >
            <ReactionIcon type={reaction} size={17} />
          </span>
        ))}
      </span>
      <span className="tabular-nums font-semibold">{totalCount}</span>
    </button>
  );
}
