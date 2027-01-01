import { ArchiveIcon as Archive } from "@phosphor-icons/react/Archive";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import type { QuizStatus, StaffQuizList } from "@veolms/contracts";

import { CourseThumbnailPlaceholder } from "../../courses/CourseThumbnailPlaceholder";

export const QUIZ_STATUS = {
  published: {
    label: "Published",
    Icon: CheckCircle,
    tone: "text-emerald-500",
    note: "Learners can take it",
  },
  draft: {
    label: "Draft",
    Icon: CircleHalf,
    tone: "text-amber-400",
    note: "Only the team sees it",
  },
  archived: {
    label: "Archived",
    Icon: Archive,
    tone: "text-(--muted)",
    note: "",
  },
} as const;

/** Who publishing reaches: a lesson's learners, a note's readers, or nobody. */
export const publishedNote = (quiz: {
  lessons: readonly { live: boolean }[];
  inNote: boolean;
}) =>
  quiz.lessons.some((lesson) => lesson.live)
    ? QUIZ_STATUS.published.note
    : quiz.inNote
      ? "Learners can take it in a note"
      : "No learner can take it yet";

export const QUIZ_RESULT = {
  passed: { label: "Passed", Icon: CheckCircle, tone: "text-emerald-500" },
  failed: { label: "Failed", Icon: XCircle, tone: "text-rose-400" },
  in_progress: {
    label: "In progress",
    Icon: CircleHalf,
    tone: "text-amber-400",
  },
  being_checked: { label: "Being checked", Icon: Clock, tone: "text-blue-400" },
  not_attempted: {
    label: "Not attempted",
    Icon: Circle,
    tone: "text-(--muted)",
  },
} as const;

export function StatusIcon({
  status,
  size = 17,
}: {
  status: QuizStatus;
  size?: number;
}) {
  const { Icon, tone } = QUIZ_STATUS[status];
  return (
    <Icon
      size={size}
      weight="fill"
      aria-hidden="true"
      className={`shrink-0 ${tone}`}
    />
  );
}

export function ResultIcon({
  result,
  size = 18,
}: {
  result: keyof typeof QUIZ_RESULT;
  size?: number;
}) {
  const { Icon, tone, label } = QUIZ_RESULT[result];
  return (
    <Icon
      size={size}
      weight={result === "not_attempted" ? "regular" : "fill"}
      role="img"
      aria-label={label}
      className={`shrink-0 ${tone}`}
    />
  );
}

export type QuizCourse = StaffQuizList["courses"][number];

/** A course's picture, whole, at 16:9. The caller gives the width. */
export function CourseCover({
  url,
  className = "",
}: {
  url: string | null | undefined;
  className?: string;
}) {
  const box = `aspect-video shrink-0 overflow-hidden rounded-[7px] ${className}`;
  return url ? (
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      className={`${box} bg-(--surface-strong) object-cover`}
    />
  ) : (
    <span
      className={`${box} block [&_[data-testid=course-thumbnail-placeholder]>div:last-child]:scale-50`}
    >
      <CourseThumbnailPlaceholder />
    </span>
  );
}

export const percent = (value: number) => `${Math.round(value)}%`;

export const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

export function ago(iso: string): string {
  const minutes = Math.max(0, (Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${Math.floor(minutes)} min ago`;
  if (minutes < 1440) return `${plural(Math.floor(minutes / 60), "hour")} ago`;
  const days = Math.floor(minutes / 1440);
  if (days < 2) return "yesterday";
  if (days < 31) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** Passed out of those with a result; none while nothing is marked. */
export function passRate(results: { passed: number; failed: number }) {
  const marked = results.passed + results.failed;
  return marked ? (results.passed / marked) * 100 : null;
}
