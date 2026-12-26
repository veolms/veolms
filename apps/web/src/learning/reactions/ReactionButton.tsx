import { useRef, type MouseEvent } from "react";
import type { DiscussionReactionType } from "@veolms/contracts";
import { ThumbsUpIcon as ThumbsUp } from "@phosphor-icons/react/ThumbsUp";
import { cheerLike } from "../../components/likeFeedback";
import { getReactionConfig } from "./reactionConstants";
import { ReactionIcon } from "./ReactionIcon";
import { ReactionPicker } from "./ReactionPicker";
import { reactionPressClasses, useReactionPress } from "./useReactionPress";

interface ReactionButtonProps {
  liked?: boolean;
  userReaction?: DiscussionReactionType | null;
  count: number;
  canParticipate?: boolean;
  onParticipationRequired?: () => void;
  onToggle: (liked: boolean, reaction?: DiscussionReactionType) => void;
  noun?: string;
  iconSize?: number;
  className?: string;
}

export function ReactionButton({
  liked = false,
  userReaction,
  count,
  canParticipate = true,
  onParticipationRequired,
  onToggle,
  noun = "",
  iconSize = 18,
  className = "",
}: ReactionButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  // Active reaction: if userReaction is set, use it. Otherwise, if liked, default to "like".
  const activeReaction: DiscussionReactionType | null =
    userReaction ?? (liked ? "like" : null);
  const isReacted = Boolean(activeReaction);
  const activeConfig = getReactionConfig(activeReaction);

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (!canParticipate) {
      e.stopPropagation();
      onParticipationRequired?.();
      return;
    }

    if (press.endsHold()) return;

    if (isReacted) {
      // Already reacted -> unlike
      onToggle(false);
    } else {
      // Not reacted -> like
      if (buttonRef.current) cheerLike(buttonRef.current);
      onToggle(true, "like");
    }
  };

  const handleSelectReaction = (reaction: DiscussionReactionType) => {
    press.close();
    buttonRef.current?.focus({ preventScroll: true });
    if (activeReaction === reaction) {
      // Re-selecting current reaction toggles it off
      onToggle(false);
    } else {
      if (buttonRef.current) cheerLike(buttonRef.current);
      onToggle(true, reaction);
    }
  };

  const press = useReactionPress({
    buttonRef,
    rowRef,
    enabled: canParticipate,
    onSelect: handleSelectReaction,
  });

  const target = noun ? ` ${noun}` : "";
  const ariaLabel = isReacted
    ? `Remove ${activeConfig.label} reaction${target}`
    : `React${target}`;

  return (
    <div className="relative inline-flex items-center" {...press.hoverProps}>
      <button
        ref={buttonRef}
        type="button"
        onClick={handleClick}
        onKeyDown={press.onKeyDown}
        aria-pressed={isReacted}
        aria-label={ariaLabel}
        data-comment-like
        className={`${reactionPressClasses} inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 transition-colors hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) ${
          isReacted ? activeConfig.colorClass : "text-(--muted)"
        } ${className}`}
      >
        <span
          data-like-icon
          className="relative inline-grid place-items-center transition-transform active:scale-125"
        >
          {activeReaction ? (
            <ReactionIcon type={activeReaction} size={iconSize + 2} />
          ) : (
            <ThumbsUp size={iconSize} className="m-px" aria-hidden="true" />
          )}
        </span>
        <span className="text-xs font-medium sm:text-sm">
          {isReacted ? activeConfig.label : "Like"}
        </span>
      </button>

      {press.openedBy && (
        <ReactionPicker
          anchorRef={buttonRef}
          rowRef={rowRef}
          currentReaction={activeReaction}
          pointedAt={press.pointedAt}
          onPoint={press.setPointedAt}
          onSelect={handleSelectReaction}
          onClose={press.close}
          autoFocusFirst={press.openedBy === "keyboard"}
        />
      )}
    </div>
  );
}
