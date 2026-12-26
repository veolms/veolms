import { useState } from "react";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { ArrowUUpLeftIcon as ArrowUUpLeft } from "@phosphor-icons/react/ArrowUUpLeft";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CalendarPlusIcon as CalendarPlus } from "@phosphor-icons/react/CalendarPlus";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { ReceiptIcon as Receipt } from "@phosphor-icons/react/Receipt";
import type { StudentCourseDetail } from "@veolms/contracts";

import {
  CourseActionMenu,
  MenuAction,
  MenuDivider,
} from "../courses/CourseActionMenu";
import { daysUntil, VALIDITY_SOON_DAYS } from "./accessValidity";
import { fullDate } from "./studentDates";

export interface StudentCourseCardProps {
  course: StudentCourseDetail;
  /** Revoking and restoring access: student.access.manage. */
  canManageAccess: boolean;
  /** Returning a payment: billing.manage. */
  canIssueRefunds: boolean;
  onOpenCourse: (course: StudentCourseDetail) => void;
  /** `card` is where the box for it opens. */
  onViewInvoice: (course: StudentCourseDetail, card: Element) => void;
  onDownloadInvoice: (course: StudentCourseDetail) => void;
  onRefund: (course: StudentCourseDetail, card: Element) => void;
  onRevokeAccess: (course: StudentCourseDetail) => void;
  onRestoreAccess: (course: StudentCourseDetail) => void;
  onExtendValidity: (course: StudentCourseDetail) => void;
  setNotice?: (message: string) => void;
}

/** How the student came by the course, and when. */
function sourceLine(course: StudentCourseDetail): string {
  if (course.refundedAt) return `Refunded ${fullDate(course.refundedAt)}`;
  if (course.enrollmentSource === "linked_course")
    return `Came with another course ${fullDate(course.enrolledAt)}`;
  const how =
    course.enrollmentSource === "admin_grant"
      ? "Given"
      : course.enrollmentSource === "partial_access"
        ? "Part of the course, from"
        : "Bought";
  return `${how} ${fullDate(course.enrolledAt)}`;
}

/** Until when the course opens, or why it does not. */
function accessLine(course: StudentCourseDetail) {
  if (course.accessStatus === "revoked") return "Access revoked";
  if (course.accessStatus === "suspended") return "Access suspended";
  if (course.accessStatus === "expired") return "Access expired";
  if (!course.accessExpiresAt) return "Lifetime access";
  const days = daysUntil(course.accessExpiresAt);
  const soon = days <= VALIDITY_SOON_DAYS;
  return (
    <span
      className={
        soon
          ? "font-semibold text-amber-600 [:root[data-theme=dark]_&]:text-amber-300"
          : undefined
      }
    >
      Until {fullDate(course.accessExpiresAt)}
      {soon ? ` · ${days} ${days === 1 ? "day" : "days"} left` : ""}
    </span>
  );
}

/** One course of a student: how far they are, and what can be done with it. */
export function StudentCourseCard({
  course,
  canManageAccess,
  canIssueRefunds,
  onOpenCourse,
  onViewInvoice,
  onDownloadInvoice,
  onRefund,
  onRevokeAccess,
  onRestoreAccess,
  onExtendValidity,
  setNotice,
}: StudentCourseCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [card, setCard] = useState<HTMLElement | null>(null);
  const hasAccess = course.accessStatus === "active";
  const canRefund = canIssueRefunds && course.refundable;
  const canRevoke = canManageAccess && hasAccess;
  const canRestore = canManageAccess && course.accessStatus === "revoked";
  // Active access can be extended; so can access that ran out on its date.
  const canExtend =
    canManageAccess && (hasAccess || course.accessStatus === "expired");
  const progress = Math.max(0, Math.min(100, course.progressPercent));

  const copyCourseLink = () => {
    const link = `${window.location.origin}/courses/${encodeURIComponent(course.courseSlug)}/overview`;
    navigator.clipboard.writeText(link).then(
      () => setNotice?.("Course link copied to clipboard."),
      () => setNotice?.("Could not copy the link. Please try again."),
    );
  };

  return (
    <article
      ref={setCard}
      className="@container/course rounded-2xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] p-3"
    >
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_2rem] grid-rows-[auto_1fr] items-start gap-x-3 @min-[330px]/course:grid-cols-[7rem_minmax(0,1fr)_2rem] @min-[330px]/course:gap-x-3.5">
        {course.courseThumbnailUrl ? (
          <img
            src={course.courseThumbnailUrl}
            alt=""
            width={112}
            height={63}
            loading="lazy"
            decoding="async"
            className="row-span-2 aspect-video w-full rounded-lg object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="row-span-2 grid aspect-video w-full place-items-center rounded-lg bg-(--surface-strong) text-(--muted)"
          >
            <BookOpen size={24} />
          </span>
        )}
        <div className="min-w-0">
          <p className="m-0 truncate text-xs/4 text-(--muted)">
            {course.completedLessonsCount} of {course.totalLessonsCount} lessons
          </p>
          <h3 className="m-0 text-sm/5 font-semibold text-(--text)">
            <button
              type="button"
              onClick={() => onOpenCourse(course)}
              className="cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-inherit hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              {course.courseTitle}
            </button>
          </h3>
        </div>
        <CourseActionMenu
          open={menuOpen}
          onOpenChange={setMenuOpen}
          ariaLabel={`Actions for ${course.courseTitle}`}
          dismissOnScroll
          className="relative z-30 -mt-1.5 -mr-1.5 shrink-0"
        >
          {course.hasInvoice && course.orderId && card ? (
            <>
              <MenuAction
                Icon={Receipt}
                label="View invoice"
                onClick={() => onViewInvoice(course, card)}
              />
              <MenuAction
                Icon={DownloadSimple}
                label="Download invoice"
                onClick={() => onDownloadInvoice(course)}
              />
            </>
          ) : null}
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
                course.accessExpiresAt ? undefined : "Lifetime access"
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
          {canRefund && card ? (
            <MenuAction
              Icon={ArrowCounterClockwise}
              label="Refund"
              destructive
              onClick={() => onRefund(course, card)}
            />
          ) : null}
          {canRevoke && (
            <MenuAction
              Icon={Prohibit}
              label="Revoke access"
              destructive
              onClick={() => onRevokeAccess(course)}
            />
          )}
        </CourseActionMenu>
        <div className="col-start-2 col-end-4 mt-1.5 flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-(--surface-strong)"
          >
            <span
              className={`block h-full rounded-full ${progress >= 100 ? "bg-emerald-500" : progress >= 50 ? "bg-(--text)" : "bg-amber-500"}`}
              style={{ width: `${progress}%` }}
            />
          </span>
          <span className="shrink-0 text-xs font-bold text-(--text) tabular-nums">
            {course.progressPercent}%
          </span>
        </div>
      </div>
      <p className="m-0 mt-2.5 flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-2 text-xs text-(--muted)">
        <span>{sourceLine(course)}</span>
        <span>{accessLine(course)}</span>
      </p>
    </article>
  );
}
