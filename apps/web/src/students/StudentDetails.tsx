import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { ChalkboardTeacherIcon as ChalkboardTeacher } from "@phosphor-icons/react/ChalkboardTeacher";
import { ChartLineUpIcon as ChartLineUp } from "@phosphor-icons/react/ChartLineUp";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { GithubLogoIcon as GithubLogo } from "@phosphor-icons/react/GithubLogo";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { LinkedinLogoIcon as LinkedinLogo } from "@phosphor-icons/react/LinkedinLogo";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PhoneIcon as Phone } from "@phosphor-icons/react/Phone";
import { PlayCircleIcon as PlayCircle } from "@phosphor-icons/react/PlayCircle";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { lazy, Suspense, useContext, useState } from "react";
import type { AdminOrder, StudentCourseDetail } from "@veolms/contracts";
import { useStartDirectChat } from "../chat/useStartDirectChat";
import { safeExternalUrl } from "../lib/external-url";
import { CourseActionMenu, MenuAction } from "../courses/CourseActionMenu";
import type { NavigateTo } from "../routing/navigation";
import { useFetchOrder } from "../services/orders";
import { useRestoreStudent, useStudent } from "../services/students";
import { useTaAccountOfLearner } from "../services/ta-accounts";
import { useCapabilities } from "../services/authorization";
import {
  StudentCourseAccessModal,
  type StudentCourseAccessChange,
} from "./StudentCourseAccessModal";
import {
  getPublicProfilePath,
  ProfileNavigationContext,
} from "../profiles/ProfileLink";
import { getNavigationIconColor } from "../shell/navigation";
import { CopyButton } from "./CopyButton";
import { BoxQuestion } from "./StudentBox";
import { StudentAvatar } from "./StudentAvatar";
import { fullDate } from "./studentDates";
import { downloadInvoice, StudentInvoiceBox } from "./StudentInvoiceBox";
import { StudentRefundBox } from "./StudentRefundBox";
import { StudentCourseCard } from "./StudentCourseCard";
import { StudentDetailsSkeleton } from "./StudentDetailsSkeleton";
import {
  SidePanelHeader,
  sidePanelIconButtonClasses,
  useSidePanel,
} from "../components/SidePanel";
import { Button } from "../components/Button";

export interface StudentDetailsProps {
  username: string;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
  /** The list is complete and this student is not in it. */
  outsideList?: boolean;
  /** The student was deleted: there is no page of theirs any more. */
  onDeleted?: () => void;
}

const squareClasses =
  "inline-flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-(--surface-strong) px-3 text-sm! font-semibold! text-(--text) transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-60";

// Only staff who may edit contact details open it, and it carries the
// contact form's validation.
const StudentContactModal = lazy(() =>
  import("./StudentContactModal").then((module) => ({
    default: module.StudentContactModal,
  })),
);

// Only staff who may close accounts open these.
const DeactivateStudentBox = lazy(() =>
  import("./StudentAccountBox").then((module) => ({
    default: module.DeactivateStudentBox,
  })),
);
const DeleteStudentBox = lazy(() =>
  import("./StudentAccountBox").then((module) => ({
    default: module.DeleteStudentBox,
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
  outsideList = false,
  onDeleted,
}: StudentDetailsProps) {
  // A phone sheet is put away before another page opens.
  const { leave, close, unsavedRef } = useSidePanel();
  // Another form in the panel takes the open box, and its words, away.
  const [pendingSwap, setPendingSwap] = useState<(() => void) | null>(null);
  const swapPanel = (swap: () => void) =>
    unsavedRef.current ? setPendingSwap(() => swap) : swap();
  const onNavigatePage: NavigateTo = (...to) =>
    leave(() => navigatePage?.(...to));
  const { data, isLoading, isError, error, refetch } = useStudent(username);
  // A learner's day-by-day progress is theirs to share; staff who see every
  // student (student.read for every course, as an admin has) can open it
  // either way. Anyone else here would only be told it is private.
  const { can, canOnCourse } = useCapabilities();
  const maySeeProgress = canOnCourse("student.read", null);
  const mayEditContact = can("student.contact.update");
  const canDeactivate = can("student.deactivate");
  const canDelete = can("student.delete");
  const canIssueRefunds = can("billing.manage");
  // A deactivated account is given nothing: it is restored, or deleted.
  const closed = data?.student?.deactivation ?? null;
  const canManageAccess = can("student.access.manage") && !closed;
  const canAssignRoles = can("role.assign") && !closed;
  const [closing, setClosing] = useState<"deactivate" | "delete" | null>(null);
  const restore = useRestoreStudent(username);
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
  const [refund, setRefund] = useState<{
    order: AdminOrder;
    course: StudentCourseDetail;
    card: Element;
  } | null>(null);
  const [invoiceFor, setInvoiceFor] = useState<{
    course: StudentCourseDetail;
    card: Element;
  } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // What the boxes open at.
  const [grantRow, setGrantRow] = useState<Element | null>(null);
  const [actions, setActions] = useState<Element | null>(null);
  const navigateTo = useContext(ProfileNavigationContext);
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

  const startRefund = (course: StudentCourseDetail, card: Element) => {
    if (!course.orderId) return;
    fetchOrder(course.orderId, "admin").then(
      (order) => {
        if (!("admin" in order)) return;
        if (order.status === "refunded") {
          setNotice?.(`Order ${order.orderNumber} is already refunded.`);
          return;
        }
        setRefund({ order, course, card });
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

  if (taPanel === "make" && student)
    return (
      <Suspense fallback={null}>
        <MakeTaPanel
          learner={{
            userId: student.id,
            name: student.displayName,
            username: student.username,
            email: student.email ?? null,
            avatarUrl: student.avatarUrl ?? null,
          }}
          onBack={() => setTaPanel(null)}
          setNotice={(notice) =>
            setNotice?.(typeof notice === "string" ? notice : notice.message)
          }
        />
      </Suspense>
    );

  if (makingTeamMember && student?.email)
    return (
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
          onBack={() => setMakingTeamMember(false)}
          setNotice={(notice) =>
            setNotice?.(typeof notice === "string" ? notice : notice.message)
          }
        />
      </Suspense>
    );

  if (extendingCourse && student)
    return (
      <Suspense fallback={null}>
        <ExtendValidityPanel
          userId={student.id}
          studentName={student.displayName || `@${student.username}`}
          studentEmail={student.email ?? null}
          course={extendingCourse}
          onBack={() => setExtendingCourse(null)}
          onExtended={(message) => setNotice?.(message)}
        />
      </Suspense>
    );

  const profilePath = student ? getPublicProfilePath(student.username) : null;
  const canOpenProgress = maySeeProgress && !closed;
  const canEditContact = mayEditContact && !closed;
  const canSeeTa = Boolean(taAccount) && (canSeeTeam || canAssignRoles);
  const canMakeTa = !taAccount && canAssignRoles && taOfLearner.isSuccess;
  const hasMore = Boolean(
    canEditContact ||
    canOpenProgress ||
    canDelete ||
    (canDeactivate && !closed) ||
    student?.phoneNo ||
    (canAssignRoles && student?.email) ||
    canSeeTa ||
    canMakeTa,
  );

  return (
    <>
      <BoxQuestion
        open={pendingSwap !== null}
        onStay={() => setPendingSwap(null)}
        onLeave={() => {
          pendingSwap?.();
          setPendingSwap(null);
        }}
      />
      <SidePanelHeader
        title={
          <>
            Students /{" "}
            <span className="font-mono font-semibold text-(--text)">
              @{username}
            </span>
          </>
        }
        actions={
          profilePath ? (
            <button
              type="button"
              onClick={() => leave(() => navigateTo?.(profilePath))}
              aria-label="Open the full page"
              title="Open the full page"
              className={sidePanelIconButtonClasses}
            >
              <ArrowSquareOut size={17} weight="bold" aria-hidden="true" />
            </button>
          ) : null
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        {isLoading ? (
          <StudentDetailsSkeleton />
        ) : isError || !student ? (
          <div className="py-10 text-center text-sm">
            <p role="alert" className="m-0 mb-4 text-(--text)">
              {error?.status === 404
                ? "This student does not exist."
                : "This student could not be loaded."}
            </p>
            {error?.status === 404 ? (
              <Button onClick={close}>Back to the list</Button>
            ) : (
              <Button onClick={() => void refetch()}>Try again</Button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <section aria-label={student.displayName}>
              <div className="flex items-center gap-3">
                <StudentAvatar
                  name={student.displayName}
                  src={student.avatarUrl}
                  size={52}
                />
                <div className="min-w-0">
                  <h3 className="m-0 truncate text-lg/6 font-bold text-(--text)">
                    {student.displayName}
                  </h3>
                  <p className="m-0 truncate text-[0.8125rem]/5 text-(--muted)">
                    Joined {fullDate(student.joinedAt)}
                  </p>
                  {outsideList ? (
                    <p className="m-0 text-[0.8125rem]/5 text-(--muted)">
                      Not in the list on the left
                    </p>
                  ) : null}
                </div>
              </div>
              {student.bio ? (
                <p className="m-0 mt-3 text-sm leading-relaxed text-(--text)">
                  {student.bio}
                </p>
              ) : null}
              {githubUrl || linkedinUrl || websiteUrl ? (
                <div className="mt-3 flex gap-2">
                  {(
                    [
                      [githubUrl, "GitHub profile", GithubLogo],
                      [linkedinUrl, "LinkedIn profile", LinkedinLogo],
                      [websiteUrl, "Personal website", Globe],
                    ] as const
                  ).map(([url, label, SiteIcon]) =>
                    url ? (
                      <a
                        key={label}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={label}
                        title={label}
                        className={`${squareClasses} w-11 px-0`}
                      >
                        <SiteIcon size={18} aria-hidden="true" />
                      </a>
                    ) : null,
                  )}
                </div>
              ) : null}
            </section>

            {closed ? (
              <div className="rounded-2xl bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3.5 py-3 text-sm text-(--text)">
                <p className="m-0 font-semibold">
                  Deactivated{closed.at ? ` ${fullDate(closed.at)}` : ""}
                  {closed.byName ? ` by ${closed.byName}` : ""}
                </p>
                {closed.reason ? (
                  <p className="m-0 mt-1 text-[0.8125rem]/5 break-words text-(--muted)">
                    {closed.reason}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* The Grant course box opens at the whole row, inside the panel. */}
            <div ref={setGrantRow} className="flex gap-2">
              {closed ? (
                canDeactivate ? (
                  <button
                    type="button"
                    disabled={restore.isPending}
                    onClick={() =>
                      restore.mutate(undefined, {
                        onSuccess: () =>
                          setNotice?.(
                            `${student.displayName}'s account is restored`,
                          ),
                        onError: (error) =>
                          setNotice?.(
                            error.message ||
                              "Could not restore. Please try again.",
                          ),
                      })
                    }
                    className={`${squareClasses} flex-1 bg-(--accent)! text-(--on-accent)!`}
                  >
                    {restore.isPending ? "Restoring…" : "Restore account"}
                  </button>
                ) : null
              ) : (
                <button
                  type="button"
                  disabled={directChat.isPending}
                  onClick={() => void directChat.openDirectByUserId(student.id)}
                  className={`${squareClasses} flex-1 bg-(--accent)! text-(--on-accent)!`}
                >
                  {directChat.isPending ? (
                    <CircleNotch
                      size={17}
                      className="shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChatCircleText
                      size={17}
                      className="shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  Message
                </button>
              )}
              {canManageAccess ? (
                <button
                  type="button"
                  onClick={() => setGrantingCourses(true)}
                  aria-haspopup="dialog"
                  className={`${squareClasses} flex-1 gap-1.5! px-2! whitespace-nowrap`}
                >
                  <Plus size={16} weight="bold" className="shrink-0" />
                  Grant course
                </button>
              ) : null}
              {hasMore ? (
                <span ref={setActions} className="shrink-0">
                  <CourseActionMenu
                    open={menuOpen}
                    onOpenChange={setMenuOpen}
                    ariaLabel="More actions"
                    dismissOnScroll
                    className="relative z-30 shrink-0"
                    triggerClassName="size-11"
                    triggerVisualClassName="size-11 rounded-xl bg-(--surface-strong) group-focus-visible/action:outline-2 group-focus-visible/action:outline-(--accent)"
                  >
                    {canEditContact ? (
                      <MenuAction
                        Icon={PencilSimple}
                        label="Edit contact"
                        onClick={() => setEditingContact(true)}
                      />
                    ) : null}
                    {student.phoneNo ? (
                      <MenuAction
                        Icon={Phone}
                        label="Call"
                        onClick={() => {
                          window.location.href = `tel:${student.phoneNo!.replace(/[^\d+]/g, "")}`;
                        }}
                      />
                    ) : null}
                    {canOpenProgress ? (
                      <MenuAction
                        Icon={ChartLineUp}
                        label="View progress"
                        onClick={() =>
                          onNavigatePage(
                            `/progress/${encodeURIComponent(student.username)}`,
                          )
                        }
                      />
                    ) : null}
                    {canAssignRoles && student.email ? (
                      <MenuAction
                        Icon={UserPlus}
                        label="Make team member"
                        onClick={() =>
                          swapPanel(() => setMakingTeamMember(true))
                        }
                      />
                    ) : null}
                    {canSeeTa ? (
                      <MenuAction
                        Icon={ChalkboardTeacher}
                        label={`TA account${taAccount?.status === "suspended" ? " (suspended)" : ""} · Manage`}
                        onClick={() => swapPanel(() => setTaPanel("manage"))}
                      />
                    ) : null}
                    {canMakeTa ? (
                      <MenuAction
                        Icon={ChalkboardTeacher}
                        label="Make TA"
                        onClick={() => swapPanel(() => setTaPanel("make"))}
                      />
                    ) : null}
                    {canDeactivate && !closed ? (
                      <MenuAction
                        Icon={Prohibit}
                        label="Deactivate account"
                        onClick={() => setClosing("deactivate")}
                      />
                    ) : null}
                    {canDelete ? (
                      <MenuAction
                        Icon={Trash}
                        label="Delete permanently"
                        destructive
                        onClick={() => setClosing("delete")}
                      />
                    ) : null}
                  </CourseActionMenu>
                </span>
              ) : null}
            </div>

            <div className="rounded-2xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] px-3.5">
              {(
                [
                  ["Email", "email", student.email],
                  ["Phone", "phone number", student.phoneNo],
                ] as const
              ).map(([label, name, value]) => (
                <div
                  key={label}
                  className="flex min-h-11.5 items-center gap-3 text-sm not-first:border-t not-first:border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                >
                  <span className="w-12 shrink-0 text-[0.8125rem] text-(--muted)">
                    {label}
                  </span>
                  {value ? (
                    <CopyButton
                      text={value}
                      label={`Copy ${name} ${value}`}
                      className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 border-0 bg-transparent p-0 font-semibold text-(--text)"
                      iconSize={17}
                    >
                      <span className="min-w-0 truncate">{value}</span>
                    </CopyButton>
                  ) : (
                    <span className="text-(--muted)">Not given</span>
                  )}
                </div>
              ))}
            </div>

            <dl className="m-0 flex flex-wrap justify-between gap-1">
              {(
                [
                  [
                    "Courses",
                    metrics?.enrolledCoursesCount,
                    BookOpen,
                    getNavigationIconColor("Courses"),
                  ],
                  [
                    "Finished",
                    metrics?.completedCoursesCount,
                    CheckCircle,
                    "#10b981",
                  ],
                  [
                    "Lessons done",
                    metrics?.totalLessonsCompleted,
                    PlayCircle,
                    getNavigationIconColor("Home"),
                  ],
                ] as const
              ).map(([label, value, StatIcon, color]) => (
                <div
                  key={label}
                  className="grid grid-cols-[auto_auto] items-center gap-x-1.5"
                >
                  <span
                    aria-hidden="true"
                    style={{ color }}
                    className="row-span-2 grid size-8 place-items-center rounded-full bg-(--surface-strong)"
                  >
                    <StatIcon size={17} weight="fill" />
                  </span>
                  <dd className="order-1 m-0 text-base/5 font-bold text-(--text) tabular-nums">
                    {value ?? 0}
                  </dd>
                  <dt className="order-2 text-xs/4 whitespace-nowrap text-(--muted)">
                    {label}
                  </dt>
                </div>
              ))}
            </dl>

            <section aria-labelledby="enrolled-courses-heading">
              <h2
                id="enrolled-courses-heading"
                className="m-0 mb-2.5 flex items-center gap-2 text-sm font-bold text-(--text)"
              >
                <BookOpen
                  size={18}
                  aria-hidden="true"
                  className="text-(--muted)"
                />
                Courses
              </h2>
              {courses.length > 0 ? (
                <div className="grid gap-2.5">
                  {courses.map((course) => (
                    <StudentCourseCard
                      key={course.courseId}
                      course={course}
                      canManageAccess={canManageAccess}
                      canIssueRefunds={canIssueRefunds}
                      onOpenCourse={openCourse}
                      onViewInvoice={(target, card) =>
                        setInvoiceFor({ course: target, card })
                      }
                      onDownloadInvoice={(target) => {
                        if (target.orderId) downloadInvoice(target.orderId);
                      }}
                      onRefund={startRefund}
                      onRevokeAccess={(target) =>
                        setAccessChange({ action: "revoke", course: target })
                      }
                      onRestoreAccess={(target) =>
                        setAccessChange({ action: "restore", course: target })
                      }
                      onExtendValidity={(course) =>
                        swapPanel(() => setExtendingCourse(course))
                      }
                      setNotice={setNotice}
                    />
                  ))}
                </div>
              ) : (
                <div className="grid justify-items-center gap-1 rounded-2xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] px-4 py-7 text-center">
                  <strong className="text-sm text-(--text)">
                    No course yet
                  </strong>
                  <span className="text-xs text-(--muted)">
                    Give access to a course and it shows up here.
                  </span>
                </div>
              )}
            </section>
          </div>
        )}

        {/* Each is mounted per opening, so nothing typed carries over. */}
        {refund ? (
          <StudentRefundBox
            key={refund.order.id}
            order={refund.order}
            courseTitle={refund.course.courseTitle}
            orderCourses={courses
              .filter((course) => course.orderId === refund.order.id)
              .map((course) => course.courseTitle)}
            linkedCourses={courses
              .filter(
                (course) =>
                  course.enrollmentSource === "linked_course" &&
                  course.accessStatus === "active",
              )
              .map((course) => course.courseTitle)}
            anchor={refund.card}
            onClose={() => setRefund(null)}
            setNotice={setNotice}
          />
        ) : null}
        {invoiceFor?.course.orderId && student ? (
          <StudentInvoiceBox
            key={invoiceFor.course.orderId}
            orderId={invoiceFor.course.orderId}
            course={invoiceFor.course}
            anchor={invoiceFor.card}
            onClose={() => setInvoiceFor(null)}
          />
        ) : null}

        {grantingCourses && student ? (
          <Suspense fallback={null}>
            <GrantCoursePanel
              userId={student.id}
              studentName={student.displayName || `@${student.username}`}
              // Lost access comes back with Restore on its card; only an
              // expired course is offered again, and the whole of a course
              // the student has part of.
              heldCourseIds={courses
                .filter(
                  (course) =>
                    course.accessStatus !== "expired" &&
                    course.enrollmentSource !== "partial_access",
                )
                .map((course) => course.courseId)}
              anchor={grantRow}
              onClose={() => setGrantingCourses(false)}
              onGranted={(count) =>
                setNotice?.(
                  `${count} ${count === 1 ? "course" : "courses"} granted`,
                )
              }
            />
          </Suspense>
        ) : null}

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
              anchor={actions}
              onClose={() => setEditingContact(false)}
              setNotice={setNotice}
            />
          </Suspense>
        ) : null}

        {closing === "deactivate" && student ? (
          <Suspense fallback={null}>
            <DeactivateStudentBox
              username={student.username}
              studentName={student.displayName || `@${student.username}`}
              anchor={actions}
              onClose={() => setClosing(null)}
              setNotice={setNotice}
            />
          </Suspense>
        ) : null}
        {closing === "delete" && student ? (
          <Suspense fallback={null}>
            <DeleteStudentBox
              username={student.username}
              studentName={student.displayName || `@${student.username}`}
              closed={Boolean(closed)}
              anchor={actions}
              onClose={() => setClosing(null)}
              onDeleted={() => onDeleted?.()}
              setNotice={setNotice}
            />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}
