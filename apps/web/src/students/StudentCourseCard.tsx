import { useState, type ReactNode } from "react";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { ArrowUUpLeftIcon as ArrowUUpLeft } from "@phosphor-icons/react/ArrowUUpLeft";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CalendarPlusIcon as CalendarPlus } from "@phosphor-icons/react/CalendarPlus";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import type { StudentCourseDetail } from "@veolms/contracts";
import {
  CourseActionMenu,
  MenuAction,
  MenuDivider,
} from "../courses/CourseActionMenu";

import { ElevatedCard } from "../components/ElevatedCard";
import {
  calendarSpan,
  daysUntil,
  formatAccessDate,
  spanLabel,
  VALIDITY_SOON_DAYS,
} from "./accessValidity";
const ACCESS_STATUS_LABEL: Record<
  Exclude<StudentCourseDetail["accessStatus"], "active">,
  string
> = {
  revoked: "Access revoked",
  suspended: "Access suspended",
  expired: "Access expired",
};

export interface StudentCourseCardProps {
  course: StudentCourseDetail;
  /** Revoking and restoring access: student.access.manage. */
  canManageAccess: boolean;
  /** Returning a payment: billing.manage. */
  canIssueRefunds: boolean;
  onOpenCourse: (course: StudentCourseDetail) => void;
  onRefund: (course: StudentCourseDetail) => void;
  onRevokeAccess: (course: StudentCourseDetail) => void;
  onRestoreAccess: (course: StudentCourseDetail) => void;
  onExtendValidity: (course: StudentCourseDetail) => void;
  setNotice?: (message: string) => void;
}

/** "1y 11m left", "23 days left", or "expired". */
function timeLeft(expiresAt: string): string {
  const days = daysUntil(expiresAt);
  if (days <= 0) return "expired";
  if (days <= VALIDITY_SOON_DAYS)
    return `${days} ${days === 1 ? "day" : "days"} left`;
  return `${spanLabel(calendarSpan(new Date(), new Date(expiresAt)), false)} left`;
}

/** "Valid till Oct 28, 2028", amber with the days left when under a month. */
function ValidityLabel({ expiresAt }: { expiresAt: string | null }) {
  if (!expiresAt) return <span>Lifetime access</span>;
  const days = daysUntil(expiresAt);
  const soon = days <= VALIDITY_SOON_DAYS;
  return (
    <span
      className={
        soon
          ? "font-semibold text-amber-600 [:root[data-theme=dark]_&]:text-amber-300"
          : undefined
      }
    >
      {formatAccessDate(expiresAt)}
      {soon ? ` · ${days} ${days === 1 ? "day" : "days"} left` : ""}
    </span>
  );
}

/** One detail: label over value on a phone, "Label value" with a dot between on wider screens. */
function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 sm:flex sm:gap-1 sm:not-first:before:mr-2 sm:not-first:before:content-['•']">
      <dt className="text-[11px] opacity-75 sm:text-xs sm:opacity-100">
        {label}
      </dt>
      <dd className="m-0 font-medium text-(--text-secondary) sm:font-normal sm:text-inherit">
        {children}
      </dd>
    </div>
  );
}

export function StudentCourseCard({
  course,
  canManageAccess,
  canIssueRefunds,
  onOpenCourse,
  onRefund,
  onRevokeAccess,
  onRestoreAccess,
  onExtendValidity,
  setNotice,
}: StudentCourseCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isCompleted = course.progressPercent >= 100;
  const hasAccess = course.accessStatus === "active";
  const canRefund = canIssueRefunds && course.refundable;
  const canRevoke = canManageAccess && hasAccess;
  const canRestore = canManageAccess && course.accessStatus === "revoked";
  // Active access can be extended; so can access that ran out on its date.
  const canExtend =
    canManageAccess && (hasAccess || course.accessStatus === "expired");

  const copyCourseLink = () => {
    const link = `${window.location.origin}/courses/${course.courseSlug}`;
    void navigator.clipboard.writeText(link);
    setNotice?.("Course link copied to clipboard.");
  };

  return (
    <ElevatedCard
      as="article"
      className="group p-4 sm:p-5 transition-all duration-200 "
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Left: Thumbnail + Title + Meta */}
        {/* Phone: thumbnail beside the title, details underneath at full width. */}
        <div className="grid min-w-0 flex-1 grid-cols-[auto_1fr] items-start gap-x-3.5 gap-y-3 md:gap-x-4 md:gap-y-2.5">
          {course.courseThumbnailUrl ? (
            <img
              src={course.courseThumbnailUrl}
              alt={course.courseTitle}
              width={96}
              height={64}
              loading="lazy"
              decoding="async"
              className="h-14 w-20 shrink-0 rounded-xl object-cover border border-(--border) shadow-xs md:row-span-2 md:h-16 md:w-24"
            />
          ) : (
            <div className="flex h-14 w-20 shrink-0 items-center md:row-span-2 md:h-16 md:w-24 justify-center rounded-xl font-bold text-xs text-(--accent-ink,var(--accent)) bg-(--accent)/10 border border-(--border) shadow-xs">
              <BookOpen size={24} weight="duotone" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                className="text-base font-bold text-(--text) hover:text-(--accent-ink,var(--accent)) transition-colors cursor-pointer"
                onClick={() => onOpenCourse(course)}
              >
                {course.courseTitle}
              </h3>
              {course.difficulty && (
                <span className="rounded-md bg-(--surface-strong) px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-(--muted) border border-(--border)">
                  {course.difficulty}
                </span>
              )}
              {course.accessStatus !== "active" && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  {ACCESS_STATUS_LABEL[course.accessStatus]}
                </span>
              )}
            </div>

            {course.courseDescription && (
              <p className="mt-1 line-clamp-1 text-xs text-(--muted)">
                {course.courseDescription}
              </p>
            )}
          </div>

          {/* Two small columns on a phone; one line with dots from sm up. */}
          <dl className="col-span-2 m-0 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs text-(--muted) sm:flex sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-1 md:col-span-1 md:col-start-2">
            <MetaItem label="Enrolled on">
              {new Date(course.enrolledAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </MetaItem>
            <MetaItem label="Source">
              <span className="capitalize">
                {course.enrollmentSource.replace("_", " ")}
              </span>
            </MetaItem>
            {course.lastAccessedAt && (
              <MetaItem label="Last active">
                {new Date(course.lastAccessedAt).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
              </MetaItem>
            )}
            {hasAccess ? (
              <MetaItem
                label={course.accessExpiresAt ? "Valid till" : "Validity"}
              >
                <ValidityLabel expiresAt={course.accessExpiresAt} />
              </MetaItem>
            ) : null}
          </dl>
        </div>

        {/* Right: Progress Meter & Actions Menu */}
        <div className="flex items-center gap-2 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-(--border)/60">
          <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[11px] text-(--muted)">
                {course.completedLessonsCount} of {course.totalLessonsCount}{" "}
                lessons
              </span>
              <span
                className={`font-bold font-mono text-xs ${
                  isCompleted
                    ? "text-emerald-500"
                    : "text-(--accent-ink,var(--accent))"
                }`}
              >
                {course.progressPercent}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-(--surface-strong) border border-(--border)/40">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.max(0, Math.min(100, course.progressPercent))}%`,
                  background: isCompleted
                    ? "var(--emerald-500, #10b981)"
                    : "var(--accent)",
                }}
              />
            </div>
          </div>

          <CourseActionMenu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            ariaLabel={`Actions for ${course.courseTitle}`}
            dismissOnScroll
            className="relative z-30 shrink-0"
          >
            <MenuAction
              Icon={ArrowSquareOut}
              label="View course"
              onClick={() => onOpenCourse(course)}
            />
            <MenuAction
              Icon={Copy}
              label="Copy course link"
              onClick={copyCourseLink}
              stayOpenMs={0}
            />

            {canExtend && (
              <MenuAction
                Icon={CalendarPlus}
                label="Extend validity"
                description={
                  course.accessExpiresAt
                    ? `Expires ${formatAccessDate(course.accessExpiresAt)} · ${timeLeft(course.accessExpiresAt)}`
                    : "Lifetime access"
                }
                disabled={!course.accessExpiresAt}
                onClick={() => onExtendValidity(course)}
              />
            )}

            {(canRefund || canRevoke || canRestore) && <MenuDivider />}

            {canRestore && (
              <MenuAction
                Icon={ArrowUUpLeft}
                label="Restore access"
                onClick={() => onRestoreAccess(course)}
              />
            )}
            {canRefund && (
              <MenuAction
                Icon={ArrowCounterClockwise}
                label="Issue refund"
                destructive
                onClick={() => onRefund(course)}
              />
            )}
            {canRevoke && (
              <MenuAction
                Icon={Prohibit}
                label="Revoke access"
                destructive
                onClick={() => onRevokeAccess(course)}
              />
            )}
          </CourseActionMenu>
        </div>
      </div>
    </ElevatedCard>
  );
}
