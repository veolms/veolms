import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { ChartLineUpIcon as ChartLineUp } from "@phosphor-icons/react/ChartLineUp";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { GithubLogoIcon as GithubLogo } from "@phosphor-icons/react/GithubLogo";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { GraduationCapIcon as GraduationCap } from "@phosphor-icons/react/GraduationCap";
import { LinkedinLogoIcon as LinkedinLogo } from "@phosphor-icons/react/LinkedinLogo";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PhoneIcon as Phone } from "@phosphor-icons/react/Phone";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrendUpIcon as TrendUp } from "@phosphor-icons/react/TrendUp";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { ChalkboardTeacherIcon as ChalkboardTeacher } from "@phosphor-icons/react/ChalkboardTeacher";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { lazy, Suspense, useState } from "react";
import type { AdminOrder, StudentCourseDetail } from "@veolms/contracts";
import { useStartDirectChat } from "../chat/useStartDirectChat";
import { safeExternalUrl } from "../lib/external-url";
import { OrderRefundModal } from "../orders/OrderRefundModal";
import type { NavigateTo } from "../routing/navigation";
import { useFetchOrder } from "../services/orders";
import { useStudent } from "../services/students";
import { useTaAccountOfLearner } from "../services/ta-accounts";
import { useCapabilities } from "../services/authorization";
import {
  StudentCourseAccessModal,
  type StudentCourseAccessChange,
} from "./StudentCourseAccessModal";
import { StudentAvatar } from "../orders/StudentAvatar";
import { StudentCourseCard } from "./StudentCourseCard";
import { StudentDetailsSkeleton } from "./StudentDetailsSkeleton";
import { SidePanelHeader, useSidePanel } from "../components/SidePanel";
import { Button } from "../components/Button";
import { ElevatedCard } from "../components/ElevatedCard";

export interface StudentDetailsProps {
  username: string;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

// Only staff who may edit contact details open it, and it carries the
// contact form's validation.
const StudentContactModal = lazy(() =>
  import("./StudentContactModal").then((module) => ({
    default: module.StudentContactModal,
  })),
);

// Only staff who may manage course access open it.
const GrantCoursePanel = lazy(() =>
  import("./GrantCoursePanel").then((module) => ({
    default: module.GrantCoursePanel,
  })),
);

// Extending one course's access, from its menu.
const ExtendValidityPanel = lazy(() =>
  import("./ExtendValidityPanel").then((module) => ({
    default: module.ExtendValidityPanel,
  })),
);

// The Team page's add-member panel, opened with this student chosen.
const MakeTaPanel = lazy(() =>
  import("../team/ta/MakeTaPanel").then((module) => ({
    default: module.MakeTaPanel,
  })),
);

const ManageTaPanel = lazy(() =>
  import("../team/ta/ManageTaPanel").then((module) => ({
    default: module.ManageTaPanel,
  })),
);

const AddMemberPanel = lazy(() =>
  import("../team/members/AddMemberPanel").then((module) => ({
    default: module.AddMemberPanel,
  })),
);

/** A student, in the side panel of the Students page. */
export function StudentDetails({
  username,
  onNavigatePage: navigatePage,
  setNotice,
}: StudentDetailsProps) {
  // A phone sheet is put away before another page opens.
  const { leave } = useSidePanel();
  const onNavigatePage: NavigateTo = (...to) =>
    leave(() => navigatePage?.(...to));
  const { data, isLoading, isError, refetch } = useStudent(username);
  // A learner's day-by-day progress is theirs to share; staff who see every
  // student (student.read for every course, as an admin has) can open it
  // either way. Anyone else here would only be told it is private.
  const { can, canOnCourse } = useCapabilities();
  const canOpenProgress = canOnCourse("student.read", null);
  const canEditContact = can("student.contact.update");
  const canManageAccess = can("student.access.manage");
  const canIssueRefunds = can("billing.manage");
  const canAssignRoles = can("role.assign");
  const [makingTeamMember, setMakingTeamMember] = useState(false);
  // A TA account linked to this learner: its codes come to their chats.
  const [taPanel, setTaPanel] = useState<"make" | "manage" | null>(null);
  const canSeeTeam = can("team.read");
  const taOfLearner = useTaAccountOfLearner(data?.student?.id, {
    enabled: canAssignRoles || canSeeTeam,
  });
  const taAccount = taOfLearner.data?.account ?? null;
  const directChat = useStartDirectChat({
    onNavigatePage,
    onError: (message) => setNotice?.(message),
  });

  // The refund dialog is the one the Orders screen uses, so it needs the
  // whole order; it is read when "Issue refund" is picked on a course.
  const fetchOrder = useFetchOrder();
  const [refundOrder, setRefundOrder] = useState<AdminOrder | null>(null);
  const [accessChange, setAccessChange] =
    useState<StudentCourseAccessChange | null>(null);
  const [editingContact, setEditingContact] = useState(false);
  const [grantingCourses, setGrantingCourses] = useState(false);
  const [extendingCourse, setExtendingCourse] =
    useState<StudentCourseDetail | null>(null);

  // The course's own page (its overview and curriculum). `/courses/<slug>`
  // alone is the old lesson address and opened the lesson player.
  const openCourse = (course: StudentCourseDetail) =>
    onNavigatePage(
      `/courses/${encodeURIComponent(course.courseSlug)}/overview`,
    );

  const startRefund = (course: StudentCourseDetail) => {
    if (!course.orderId) return;
    fetchOrder(course.orderId, "admin").then(
      (order) => {
        if (!("admin" in order)) return;
        if (order.status === "refunded") {
          setNotice?.(`Order ${order.orderNumber} is already refunded.`);
          return;
        }
        setRefundOrder(order);
      },
      () =>
        setNotice?.(
          "The order for this course could not be opened. Please try again.",
        ),
    );
  };

  const student = data?.student;
  const githubUrl = safeExternalUrl(student?.socials?.githubUrl);
  const linkedinUrl = safeExternalUrl(student?.socials?.linkedinUrl);
  const websiteUrl = safeExternalUrl(student?.socials?.websiteUrl);
  const metrics = data?.metrics;
  const courses = data?.courses ?? [];

  const handleCopyEmail = () => {
    if (
      student?.email &&
      typeof navigator !== "undefined" &&
      navigator.clipboard
    ) {
      void navigator.clipboard.writeText(student.email);
      setNotice?.(`Email ${student.email} copied to clipboard.`);
    }
  };

  if (taPanel === "manage" && taAccount)
    return (
      <Suspense fallback={null}>
        <ManageTaPanel
          userId={taAccount.userId}
          onClose={() => setTaPanel(null)}
          setNotice={(notice) =>
            setNotice?.(typeof notice === "string" ? notice : notice.message)
          }
        />
      </Suspense>
    );

  return (
    <>
      <SidePanelHeader title="Student" />
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {isLoading ? (
          <StudentDetailsSkeleton />
        ) : isError || !student ? (
          <div className="py-10 text-center text-sm">
            <p role="alert" className="m-0 mb-4 text-(--text)">
              This student could not be loaded.
            </p>
            <Button onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <section aria-label={student.displayName}>
              <div className="flex items-center gap-3.5">
                <StudentAvatar
                  name={student.displayName}
                  username={student.username}
                  avatarUrl={student.avatarUrl ?? null}
                  size="md"
                />
                <div className="min-w-0">
                  <h3 className="m-0 truncate text-lg font-bold text-(--text)">
                    {student.displayName}
                  </h3>
                  <p className="m-0 truncate font-mono text-xs text-(--muted)">
                    @{student.username}
                  </p>
                </div>
              </div>
              {student.bio ? (
                <p className="m-0 mt-3 text-sm leading-relaxed text-(--text-secondary)">
                  {student.bio}
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                {student.email && (
                  <button
                    type="button"
                    onClick={handleCopyEmail}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface)_70%,transparent)] px-2.5 py-1 font-medium text-(--text-secondary) hover:text-(--accent-ink,var(--accent)) hover:border-(--accent) transition-colors cursor-pointer"
                    title="Click to copy email"
                  >
                    <EnvelopeSimple
                      size={14}
                      className="shrink-0 text-(--muted)"
                    />
                    <span className="font-mono text-[11.5px]">
                      {student.email}
                    </span>
                  </button>
                )}

                {student.phoneNo && (
                  <a
                    href={`tel:${student.phoneNo.replace(/[^\d+]/g, "")}`}
                    title="Call this number"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface)_70%,transparent)] px-2.5 py-1 font-medium text-(--muted) transition-colors hover:border-(--accent) hover:text-(--accent-ink,var(--accent))"
                  >
                    <Phone size={14} className="shrink-0" />
                    <span className="font-mono text-[11.5px]">
                      {student.phoneNo}
                    </span>
                  </a>
                )}

                {canEditContact ? (
                  <button
                    type="button"
                    onClick={() => setEditingContact(true)}
                    aria-haspopup="dialog"
                    className="relative tap-area inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface)_70%,transparent)] px-2.5 py-1 font-medium text-(--muted) transition-colors hover:border-(--accent) hover:text-(--accent-ink,var(--accent))"
                  >
                    <PencilSimple size={14} className="shrink-0" />
                    <span>Edit contact</span>
                  </button>
                ) : null}

                {canAssignRoles && student.email ? (
                  <button
                    type="button"
                    onClick={() => setMakingTeamMember(true)}
                    aria-haspopup="dialog"
                    className="relative tap-area inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface)_70%,transparent)] px-2.5 py-1 font-medium text-(--muted) transition-colors hover:border-(--accent) hover:text-(--accent-ink,var(--accent))"
                  >
                    <UserPlus size={14} className="shrink-0" />
                    <span>Make team member</span>
                  </button>
                ) : null}

                {taAccount && (canSeeTeam || canAssignRoles) ? (
                  <button
                    type="button"
                    onClick={() => setTaPanel("manage")}
                    aria-haspopup="dialog"
                    className="relative tap-area inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] px-2.5 py-1 font-medium text-(--accent-ink,var(--accent)) transition-colors hover:border-(--accent)"
                  >
                    <ChalkboardTeacher size={14} className="shrink-0" />
                    <span>
                      TA account
                      {taAccount.status === "suspended" ? " (suspended)" : ""} ·
                      Manage
                    </span>
                  </button>
                ) : canAssignRoles && taOfLearner.isSuccess ? (
                  <button
                    type="button"
                    onClick={() => setTaPanel("make")}
                    aria-haspopup="dialog"
                    className="relative tap-area inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface)_70%,transparent)] px-2.5 py-1 font-medium text-(--muted) transition-colors hover:border-(--accent) hover:text-(--accent-ink,var(--accent))"
                  >
                    <ChalkboardTeacher size={14} className="shrink-0" />
                    <span>Make TA</span>
                  </button>
                ) : null}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={directChat.isPending}
                  onClick={() => void directChat.openDirectByUserId(student.id)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-(--accent) px-3.5 text-xs font-semibold text-(--on-accent,#ffffff) shadow-xs transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {directChat.isPending ? (
                    <CircleNotch
                      size={15}
                      className="animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChatCircleText
                      size={16}
                      weight="bold"
                      aria-hidden="true"
                    />
                  )}
                  Direct message
                </button>
                {canOpenProgress ? (
                  <button
                    type="button"
                    onClick={() =>
                      onNavigatePage(
                        `/progress/${encodeURIComponent(student.username)}`,
                      )
                    }
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_75%,transparent)] px-3 text-xs font-semibold text-(--text) transition-colors hover:border-(--accent) hover:text-(--accent-ink,var(--accent)) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
                  >
                    <ChartLineUp size={16} weight="bold" aria-hidden="true" />
                    View progress
                  </button>
                ) : null}
                {githubUrl && (
                  <a
                    href={githubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_75%,transparent)] text-(--muted) hover:text-(--accent-ink,var(--accent)) hover:border-(--accent) transition-colors"
                    title="GitHub Profile"
                  >
                    <GithubLogo size={18} weight="duotone" />
                  </a>
                )}
                {linkedinUrl && (
                  <a
                    href={linkedinUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_75%,transparent)] text-(--muted) hover:text-(--accent-ink,var(--accent)) hover:border-(--accent) transition-colors"
                    title="LinkedIn Profile"
                  >
                    <LinkedinLogo size={18} weight="duotone" />
                  </a>
                )}
                {websiteUrl && (
                  <a
                    href={websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_75%,transparent)] text-(--muted) hover:text-(--accent-ink,var(--accent)) hover:border-(--accent) transition-colors"
                    title="Personal Website"
                  >
                    <Globe size={18} weight="duotone" />
                  </a>
                )}
              </div>
            </section>

            <dl className="m-0 flex flex-col gap-2.5 text-sm">
              {(
                [
                  [
                    "Joined",
                    new Date(student.joinedAt).toLocaleDateString(undefined, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    }),
                  ],
                  ["Courses", metrics?.enrolledCoursesCount ?? 0],
                  ["Finished", metrics?.completedCoursesCount ?? 0],
                  ["Still learning", metrics?.inProgressCoursesCount ?? 0],
                  ["Lessons done", metrics?.totalLessonsCompleted ?? 0],
                  [
                    "Average progress",
                    `${metrics?.averageProgressPercent ?? 0}%`,
                  ],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-(--muted)">{label}</dt>
                  <dd className="m-0 font-semibold text-(--text) tabular-nums">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>

            {/* Enrolled courses list */}
            <section aria-labelledby="enrolled-courses-heading">
              <div className="flex items-center justify-between mb-4">
                <h2
                  id="enrolled-courses-heading"
                  className="text-lg font-bold text-(--text) tracking-tight"
                >
                  Courses ({courses.length})
                </h2>
                {canManageAccess && courses.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setGrantingCourses(true)}
                    aria-haspopup="dialog"
                    className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-(--accent)/12 px-3.5 text-sm font-semibold text-(--accent-ink) transition-colors hover:bg-(--accent)/20"
                  >
                    <Plus size={16} weight="bold" className="shrink-0" />
                    <span>Grant course</span>
                  </button>
                ) : null}
              </div>

              {courses.length > 0 ? (
                <div className="space-y-3 ">
                  {courses.map((course) => (
                    <StudentCourseCard
                      key={course.courseId}
                      course={course}
                      canManageAccess={canManageAccess}
                      canIssueRefunds={canIssueRefunds}
                      onOpenCourse={openCourse}
                      onRefund={startRefund}
                      onRevokeAccess={(target) =>
                        setAccessChange({ action: "revoke", course: target })
                      }
                      onRestoreAccess={(target) =>
                        setAccessChange({ action: "restore", course: target })
                      }
                      onExtendValidity={setExtendingCourse}
                      setNotice={setNotice}
                    />
                  ))}
                </div>
              ) : (
                /* Clean Empty State Card */
                <ElevatedCard
                  as="div"
                  className="flex flex-col items-center justify-center p-8 text-center"
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-(--accent)/12 text-(--accent-ink,var(--accent)) mb-3">
                    <GraduationCap size={26} weight="duotone" />
                  </div>

                  <h3 className="text-base font-bold text-(--text)">
                    No courses enrolled yet
                  </h3>
                  <p className="mt-1 text-xs text-(--muted) max-w-sm leading-relaxed">
                    This student has an account but is not enrolled in any
                    academy course yet.
                  </p>
                  {canManageAccess ? (
                    <button
                      type="button"
                      onClick={() => setGrantingCourses(true)}
                      aria-haspopup="dialog"
                      className="mt-4 inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-(--accent) px-4 text-sm font-semibold text-(--on-accent) transition-[filter] hover:brightness-110"
                    >
                      <Plus size={16} weight="bold" className="shrink-0" />
                      <span>Grant course</span>
                    </button>
                  ) : null}
                </ElevatedCard>
              )}
            </section>
          </div>
        )}

        {/* Keyed per opening so one order's amount, reason and "preserve
          access" tick never carry over to the next. */}
        <OrderRefundModal
          key={refundOrder?.id ?? "closed"}
          order={refundOrder}
          onClose={() => setRefundOrder(null)}
          setNotice={setNotice}
        />

        {accessChange && student ? (
          <StudentCourseAccessModal
            change={accessChange}
            studentId={student.id}
            studentName={student.displayName || `@${student.username}`}
            onClose={() => setAccessChange(null)}
            setNotice={setNotice}
          />
        ) : null}

        {editingContact && student ? (
          <Suspense fallback={null}>
            <StudentContactModal
              username={student.username}
              studentName={student.displayName || `@${student.username}`}
              email={student.email ?? null}
              phoneNo={student.phoneNo ?? null}
              onClose={() => setEditingContact(false)}
              setNotice={setNotice}
            />
          </Suspense>
        ) : null}

        {extendingCourse && student ? (
          <Suspense fallback={null}>
            <ExtendValidityPanel
              userId={student.id}
              studentName={student.displayName || `@${student.username}`}
              studentEmail={student.email ?? null}
              course={extendingCourse}
              onClose={() => setExtendingCourse(null)}
              onExtended={(message) => {
                setExtendingCourse(null);
                setNotice?.(message);
              }}
            />
          </Suspense>
        ) : null}

        {grantingCourses && student ? (
          <Suspense fallback={null}>
            <GrantCoursePanel
              userId={student.id}
              studentName={student.displayName || `@${student.username}`}
              // Lost access comes back with Restore on its card; only an
              // expired course is offered again.
              heldCourseIds={courses
                .filter((course) => course.accessStatus !== "expired")
                .map((course) => course.courseId)}
              onClose={() => setGrantingCourses(false)}
              onGranted={(count) => {
                setGrantingCourses(false);
                setNotice?.(
                  `${student.displayName || `@${student.username}`} can open ${count === 1 ? "the course" : `${count} courses`} now.`,
                );
              }}
            />
          </Suspense>
        ) : null}

        {taPanel === "make" && student ? (
          <Suspense fallback={null}>
            <MakeTaPanel
              learner={{
                userId: student.id,
                name: student.displayName,
                username: student.username,
                email: student.email ?? null,
                avatarUrl: student.avatarUrl ?? null,
              }}
              onClose={() => setTaPanel(null)}
              setNotice={(notice) =>
                setNotice?.(
                  typeof notice === "string" ? notice : notice.message,
                )
              }
            />
          </Suspense>
        ) : null}

        {makingTeamMember && student?.email ? (
          <Suspense fallback={null}>
            <AddMemberPanel
              initialUser={{
                userId: student.id,
                name: student.displayName,
                username: student.username,
                email: student.email,
                avatarUrl: student.avatarUrl ?? null,
                isMember: false,
                roles: [],
              }}
              onClose={() => setMakingTeamMember(false)}
              setNotice={(notice) =>
                setNotice?.(
                  typeof notice === "string" ? notice : notice.message,
                )
              }
            />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}
