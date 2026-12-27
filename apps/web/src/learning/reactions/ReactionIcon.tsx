import type { DiscussionReactionType } from "@veolms/contracts";
import { HandHeartIcon as HandHeart } from "@phosphor-icons/react/HandHeart";
import { HandsClappingIcon as HandsClapping } from "@phosphor-icons/react/HandsClapping";
import { HeartIcon as Heart } from "@phosphor-icons/react/Heart";
import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react/Lightbulb";
import { ThumbsUpIcon as ThumbsUp } from "@phosphor-icons/react/ThumbsUp";

const GLYPHS = {
  like: ThumbsUp,
  celebrate: HandsClapping,
  support: HandHeart,
  love: Heart,
  insightful: Lightbulb,
};

/** Below this the outline would blur into the shape, so it is left out. */
const OUTLINE_FROM_PX = 24;

/** A laughing face: the icon set has none. */
function LaughingFace({ fill, line }: { fill: string; line: string }) {
  return (
    <g strokeLinecap="round" strokeLinejoin="round" stroke={line}>
      <path
        d="M12 20.5q4-6 8 0M28 20.5q4-6 8 0"
        fill="none"
        strokeWidth={3.2}
      />
      <path d="M12 26.5h24a12 11.5 0 0 1-24 0z" fill={fill} strokeWidth={2.6} />
    </g>
  );
}

/**
 * A reaction's own picture: a coloured disc with the shape on it, the same
 * in every theme so that each reaction is known by its colour. Large ones
 * (the picker) are outlined, small ones (beside a count) are plain.
 */
export function ReactionIcon({
  type,
  size = 20,
  className = "",
}: {
  type: DiscussionReactionType;
  size?: number;
  className?: string;
}) {
  const color = `var(--reaction-${type})`;
  const outlined = size >= OUTLINE_FROM_PX;
  const fill = outlined ? `color-mix(in srgb, ${color} 12%, white)` : "white";
  const line = outlined ? `color-mix(in srgb, ${color} 42%, black)` : "white";
  const Glyph = type === "funny" ? null : GLYPHS[type];
  const place = { x: 9, y: 9, size: 30 };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <circle cx={24} cy={24} r={24} fill={color} />
      {Glyph ? (
        <>
          <Glyph {...place} weight="fill" color={fill} />
          {outlined && <Glyph {...place} weight="bold" color={line} />}
        </>
      ) : (
        <LaughingFace fill={fill} line={line} />
      )}
    </svg>
  );
}
