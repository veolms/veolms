import type {
  CodingFile,
  CodingLesson,
  CodingSubmissionSummary,
} from "@veolms/contracts";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import { useState } from "react";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { TimeAgo } from "../../components/TimeAgo";
import { SubmissionDetail } from "../../coding-practice/learner/ProblemPane";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { getApiError } from "../../lib/api-error";
import { useCodingSubmissions } from "../../services/coding-practice";

const verdict = (row: CodingSubmissionSummary) =>
  row.status === "checking"
    ? { words: "Being checked", icon: Clock, tone: "text-(--muted)" }
    : row.status === "error"
      ? { words: "Could not be checked", icon: Clock, tone: "text-(--muted)" }
      : row.passed
        ? { words: "Solved", icon: CheckCircle, tone: "text-(--pass)" }
        : { words: "Not yet", icon: XCircle, tone: "text-(--code-fail)" };

/** Every submit, with its code. */
export function TriesTab({
  lesson,
  onLoadCode,
}: {
  lesson: CodingLesson;
  onLoadCode: (files: CodingFile[]) => void;
}) {
  const tries = useCodingSubmissions(lesson.assignment.id);
  const [openId, setOpenId] = useState<string | null>(null);
  if (tries.isLoading)
    return (
      <span role="status" aria-label="Loading your tries">
        <LoadingSpinnerIcon size={20} />
      </span>
    );
  if (tries.error)
    return (
      <p role="alert" className="text-sm text-(--code-fail)">
        {getApiError(tries.error).message}
      </p>
    );
  const rows = tries.data ?? [];
  const open = rows.find((row) => row.id === openId);
  if (open)
    return (
      <SubmissionDetail
        submission={open}
        words={{ back: "All my tries", verdict: verdict(open).words }}
        lesson={lesson}
        onBack={() => setOpenId(null)}
        onLoadCode={onLoadCode}
      />
    );
  if (rows.length === 0) return <NoTries />;
  return (
    <ul className="m-0 -mx-2 grid list-none gap-1 p-0">
      {rows.map((row) => {
        const { words, icon: Mark, tone } = verdict(row);
        return (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => setOpenId(row.id)}
              className={`grid w-full cursor-pointer grid-cols-[1.5rem_minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl border-0 bg-transparent px-2 py-3 text-left text-[0.9375rem]! font-normal! text-(--text-secondary) hover:bg-(--hover) ${FOCUS_RING}`}
            >
              <Mark
                size={22}
                weight="fill"
                aria-hidden="true"
                className={tone}
              />
              <span>
                <b className="block font-bold text-(--text)">{words}</b>
                {row.passedCount} of {row.totalCount} tests passed
              </span>
              <TimeAgo
                value={row.createdAt}
                className="text-[0.8125rem] text-(--soft)"
              />
              <CaretRight
                size={13}
                weight="bold"
                aria-hidden="true"
                className="text-(--muted)"
              />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export const NoTries = () => (
  <p className="text-[0.9375rem] text-(--text-secondary)">
    Nothing yet. Every Submit is kept here with its code.
  </p>
);
