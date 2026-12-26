import { useLayoutEffect, useRef, type MouseEvent } from "react";
import type { DiscussionReactionType } from "@veolms/contracts";
import { ThumbsUpIcon as ThumbsUp } from "@phosphor-icons/react/ThumbsUp";
import {
  celebrateLike,
  playLikeSound,
  prefersReducedMotion,
} from "../components/likeFeedback";
import { getReactionConfig } from "../learning/reactions/reactionConstants";
import { ReactionIcon } from "../learning/reactions/ReactionIcon";
import { ReactionPicker } from "../learning/reactions/ReactionPicker";
import {
  reactionPressClasses,
  useReactionPress,
} from "../learning/reactions/useReactionPress";

/**
 * The like button of the Discussions page: the thumb and the count alone
 * (0 included), with support for LinkedIn-style reactions on hover/long-press.
 */
export function DiscussionLikeButton({
  liked,
  userReaction,
  count,
  onToggle,
  noun = "",
  iconSize = 15,
}: {
  liked: boolean;
  userReaction?: DiscussionReactionType | null;
  count: number;
  onToggle: (liked: boolean, reaction?: DiscussionReactionType) => void;
  noun?: string;
  iconSize?: number;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLSpanElement>(null);
  const numberRef = useRef<HTMLSpanElement>(null);
  const rollRef = useRef<"up" | "down" | null>(null);
  const shown = Math.max(0, count);

  const activeReaction: DiscussionReactionType | null =
    userReaction ?? (liked ? "like" : null);
  const isReacted = Boolean(activeReaction);
  const activeConfig = getReactionConfig(activeReaction);

  // The number rolls in from below when it goes up and from above when it
  // goes down, after the press that changed it.
  useLayoutEffect(() => {
    const direction = rollRef.current;
    rollRef.current = null;
    if (!direction || !numberRef.current || prefersReducedMotion()) return;
    numberRef.current.animate(
      [
        {
          transform: `translateY(${direction === "up" ? 70 : -70}%)`,
          opacity: 0,
        },
        { transform: "translateY(0)", opacity: 1 },
      ],
      { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, [shown]);

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (e.detail > 1) return;

    if (press.endsHold()) return;

    const willLike = !liked;
    rollRef.current = willLike ? "up" : "down";
    if (willLike) {
      playLikeSound();
      if (iconRef.current) celebrateLike(iconRef.current);
      onToggle(true, "like");
    } else {
      onToggle(false);
    }
  };

  const handleSelectReaction = (reaction: DiscussionReactionType) => {
    press.close();
    buttonRef.current?.focus({ preventScroll: true });

    if (activeReaction === reaction) {
      rollRef.current = "down";
      onToggle(false);
    } else {
      rollRef.current = isReacted ? null : "up";
      playLikeSound();
      if (iconRef.current) celebrateLike(iconRef.current);
      onToggle(true, reaction);
    }
  };

  const press = useReactionPress({
    buttonRef,
    rowRef,
    onSelect: handleSelectReaction,
  });

  const target = noun ? ` ${noun}` : "";
  const ariaLabel = `${liked ? `Remove ${activeConfig.label} reaction` : "Like"}${target}, ${shown} ${
    shown === 1 ? "like" : "likes"
  }`;

  return (
    <div className="relative inline-flex items-center" {...press.hoverProps}>
      <button
        ref={buttonRef}
        type="button"
        aria-pressed={isReacted}
        aria-label={ariaLabel}
        data-comment-like
        onClick={handleClick}
        onKeyDown={press.onKeyDown}
        className={`${reactionPressClasses} relative tap-area inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[0.8125rem] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-(--accent) ${
          isReacted
            ? activeConfig.colorClass
            : "text-(--muted) hover:text-(--text)"
        }`}
      >
        <span ref={iconRef} className="relative inline-grid place-items-center">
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
