import type { ChallengeItemView } from "@veolms/contracts";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { Link, useLocation } from "react-router";
import { buttonClassName } from "../../components/Button";
import { problemLink } from "./challenge";
import { DifficultyChip } from "./DifficultyChip";

/**
 * Under the next problem's title: what it takes, and the
 * button, at the right end where there is room.
 */
export function ProblemFoot({
  item,
  courseSlug,
}: {
  item: ChallengeItemView;
  courseSlug: string;
}) {
  const location = useLocation();
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm font-semibold text-(--text-secondary)">
      <DifficultyChip difficulty={item.difficulty} />
      <span className="inline-flex items-center gap-1.5">
        <Clock size={18} aria-hidden="true" />
        About {item.estimatedMinutes} min
      </span>
      {item.hidden && !item.pattern ? (
        <span className="inline-flex items-center gap-1.5">
          <EyeSlash size={18} aria-hidden="true" />
          Pattern hidden
        </span>
      ) : null}
      {/* Its own line on a phone. */}
      <span className="basis-full @min-[30rem]:ml-auto @min-[30rem]:basis-auto">
        <Link
          {...problemLink(courseSlug, item.assignmentId, location.pathname)}
          className={buttonClassName({ className: "h-12! px-6! text-base!" })}
        >
          {/* A "make it fast" starts from the learner's own first part. */}
          {item.partOneAssignmentId ? "Continue" : "Start problem"}
        </Link>
      </span>
    </div>
  );
}
