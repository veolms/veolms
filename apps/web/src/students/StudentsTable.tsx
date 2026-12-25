import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { useVirtualizer, useWindowVirtualizer } from "@tanstack/react-virtual";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import type { StudentListItem } from "@veolms/contracts";
import { useStartDirectChat } from "../chat/useStartDirectChat";
import type { NavigateTo } from "../routing/navigation";
import { getApplicationScrollElement } from "../shell/applicationScroll";
import { ElevatedCard } from "../components/ElevatedCard";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import {
  openRowLineClasses,
  PanelRowArrow,
} from "../components/PanelRowButton";
import { getNavigationIconColor } from "../shell/navigation";
import type { SidebarPreferences } from "../settings/settingsPreferences";
import { CopyButton } from "./CopyButton";
import { StudentAvatar } from "./StudentAvatar";
import { StudentProfilePopup } from "./StudentProfilePopup";
import { listDate } from "./studentDates";
import type { StudentSort } from "./useStudentsFilter";

const STUDENT_ROW_ESTIMATE = 77;
const STUDENT_ROW_OVERSCAN = 8;
const STUDENT_LOAD_AHEAD = 12;

/**
 * Learner, contact, courses, date, arrow. Where the list is short of room (a
 * student open beside it) the contact column goes.
 */
const wideColumns =
  "grid grid-cols-[minmax(0,1.6fr)_minmax(0,0.9fr)_5.75rem_1rem] items-center gap-x-4.5 px-5.5 @min-[1000px]/students:grid-cols-[minmax(0,1.35fr)_minmax(0,1.2fr)_minmax(0,0.75fr)_5.75rem_1rem] @min-[1000px]/students:gap-x-5";
const contactColumn = "hidden @min-[1000px]/students:grid";

export interface StudentsTableProps {
  students: readonly StudentListItem[];
  /** The one open in the side panel. */
  openUsername?: string | null;
  onOpenStudent: (username: string) => void;
  /** One card per student, as on a phone. */
  compact: boolean;
  /** The order, which decides what the date column says. */
  sortBy: StudentSort;
  /** The search, to show the number it found instead of the email. */
  search: string;
  totalCount?: number;
  isLoading: boolean;
  isTransitioning?: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /** The last page asked for did not load. */
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
  sidebarPreferences?: SidebarPreferences | null;
}

type StudentVirtualizer = {
  getTotalSize: () => number;
  getVirtualItems: () => readonly {
    index: number;
    start: number;
  }[];
  measureElement: (element: Element | null) => void;
};

function getStudentListScrollMargin(
  feed: HTMLElement | null,
  scrollport: HTMLElement | null,
): number {
  if (!feed || typeof window === "undefined") return 0;

  const feedRect = feed.getBoundingClientRect();
  if (scrollport) {
    return (
      feedRect.top -
      scrollport.getBoundingClientRect().top +
      scrollport.scrollTop
    );
  }

  return feedRect.top + window.scrollY;
}

function useStudentScrollMode() {
  const [useWindowScroll, setUseWindowScroll] = useState(true);

  useLayoutEffect(() => {
    const syncScrollMode = () => {
      setUseWindowScroll(getApplicationScrollElement() === null);
    };

    syncScrollMode();
    window.addEventListener("resize", syncScrollMode);
    return () => window.removeEventListener("resize", syncScrollMode);
  }, []);

  return useWindowScroll;
}

function useStudentScrollMargin(
  feedRef: RefObject<HTMLDivElement | null>,
  useWindowScroll: boolean,
  itemCount: number,
) {
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const syncScrollMargin = () => {
      const nextMargin = getStudentListScrollMargin(
        feedRef.current,
        useWindowScroll ? null : getApplicationScrollElement(),
      );
      setScrollMargin((current) =>
        Math.abs(current - nextMargin) > 1 ? nextMargin : current,
      );
    };

    syncScrollMargin();
    window.addEventListener("resize", syncScrollMargin);
    return () => window.removeEventListener("resize", syncScrollMargin);
  }, [feedRef, itemCount, useWindowScroll]);

  return scrollMargin;
}

interface RowLook {
  compact: boolean;
  sortBy: StudentSort;
  search: string;
  courseColor: string;
}

function CourseCount({
  student,
  compact,
  color,
}: {
  student: StudentListItem;
  compact: boolean;
  color: string;
}) {
  const count = student.enrolledCoursesCount;
  const done = student.completedCoursesCount;
  if (count === 0)
    return <span className="text-sm text-(--muted)">No course</span>;
  return (
    <span className="grid min-w-0 justify-items-start">
      <span className="inline-flex items-center gap-1.75 text-sm/5 whitespace-nowrap text-(--text)">
        <BookOpen
          size={17}
          aria-hidden="true"
          className="shrink-0 @max-[330px]/students:hidden"
          style={{ color }}
        />
        {count} {count === 1 ? "course" : "courses"}
        {done > 0 && compact ? `, ${done} done` : ""}
      </span>
      {done > 0 && !compact ? (
        <span className="pl-6 text-[0.8125rem]/5 text-(--muted)">
          {done} done
        </span>
      ) : null}
    </span>
  );
}

function Contact({
  name,
  value,
  onRow,
}: {
  name: string;
  value: string;
  /** In a phone's card: no mark, to leave the email its room. */
  onRow?: boolean;
}) {
  return (
    <CopyButton
      text={value}
      label={`Copy ${name} ${value}`}
      className={`inline-flex max-w-full min-w-0 items-center gap-1.75 text-(--text) ${onRow ? "min-h-10.5" : ""}`}
      iconClassName={
        onRow
          ? "hidden!"
          : "opacity-0 [button:hover>&]:opacity-100 [button:focus-visible>&]:opacity-100"
      }
    >
      <span
        className={`min-w-0 truncate ${onRow ? "text-[0.8125rem]" : "text-sm/5.5"}`}
      >
        {value}
      </span>
    </CopyButton>
  );
}

interface StudentVirtualRowProps extends RowLook {
  student: StudentListItem;
  dataIndex: number;
  measureElement: (element: Element | null) => void;
  transform: string;
  /** Open in the side panel. */
  open: boolean;
  onNavigateStudent: (username: string) => void;
  onMessageStudent: (studentId: string) => void;
}

const StudentVirtualRow = memo(function StudentVirtualRow({
  student,
  dataIndex,
  measureElement,
  transform,
  open,
  compact,
  sortBy,
  search,
  courseColor,
  onNavigateStudent,
  onMessageStudent,
}: StudentVirtualRowProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The row's own buttons keep their keys.
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onNavigateStudent(student.username);
    }
  };

  const when =
    sortBy === "progress"
      ? `${student.averageProgressPercent}%`
      : listDate(sortBy === "enrolled" ? student.enrolledAt : student.joinedAt);
  // A search by number shows the number that was found.
  const byPhone =
    /^\+?\d+$/.test(search) && Boolean(student.phoneNo?.includes(search));
  const found = byPhone ? student.phoneNo : student.email;

  const profile = (
    <span className="max-w-full min-w-0 justify-self-start">
      <StudentProfilePopup
        student={student}
        onMessage={onMessageStudent}
        trigger={
          <button
            type="button"
            aria-label={`Profile of ${student.displayName}`}
            onKeyDown={(event) => event.stopPropagation()}
            className={`group/name flex max-w-full min-w-0 cursor-pointer items-center rounded-lg border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--accent) ${compact ? "gap-3" : "gap-4"}`}
          >
            <StudentAvatar name={student.displayName} src={student.avatarUrl} />
            <span className="min-w-0">
              <span className="block truncate text-[0.9375rem]/6 font-semibold text-(--text) underline-offset-4 group-hover/name:underline group-aria-expanded/name:underline">
                {student.displayName}
              </span>
              <span className="block truncate text-sm/5 text-(--muted)">
                @{student.username}
              </span>
            </span>
          </button>
        }
      />
    </span>
  );

  return (
    <div
      ref={measureElement}
      data-index={dataIndex}
      data-open={open ? "" : undefined}
      role="row"
      tabIndex={0}
      aria-label={`View profile of ${student.displayName}`}
      onClick={() => onNavigateStudent(student.username)}
      onKeyDown={handleKeyDown}
      className={`item-look absolute inset-x-0 top-0 cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] data-open:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] data-open:hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) ${openRowLineClasses} ${
        compact
          ? "grid grid-cols-[minmax(0,1fr)_auto_1rem] gap-x-2.5 px-3.5 pt-3.25 pb-1.25"
          : `min-h-19 py-3.5 ${wideColumns}`
      }`}
      style={{ transform }}
    >
      {compact ? (
        <>
          <div role="cell" className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
            {profile}
          </div>
          <div
            role="cell"
            className="pt-0.5 text-[0.8125rem] whitespace-nowrap text-(--muted)"
          >
            {sortBy === "enrolled" ? "Enrolled " : ""}
            {when}
          </div>
          <span className="row-span-2 self-center">
            <PanelRowArrow />
          </span>
          <div
            role="cell"
            className="col-span-2 flex min-h-10.5 min-w-0 items-center gap-3.5 pl-14 @max-[330px]/students:pl-0"
          >
            <span className="shrink-0">
              <CourseCount student={student} compact color={courseColor} />
            </span>
            {found ? (
              <Contact
                name={byPhone ? "phone number" : "email"}
                value={found}
                onRow
              />
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div role="cell" className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
            {profile}
          </div>
          <div
            role="cell"
            className={`min-w-0 justify-items-start ${contactColumn}`}
          >
            {student.email ? (
              <Contact name="email" value={student.email} />
            ) : null}
            {student.phoneNo ? (
              <Contact name="phone number" value={student.phoneNo} />
            ) : null}
          </div>
          <div role="cell" className="min-w-0">
            <CourseCount
              student={student}
              compact={false}
              color={courseColor}
            />
          </div>
          <div role="cell" className="text-sm whitespace-nowrap text-(--muted)">
            {when}
          </div>
          <PanelRowArrow />
        </>
      )}
    </div>
  );
});

interface VirtualizedStudentSurfaceProps {
  students: readonly StudentListItem[];
  totalCount?: number;
  isLoading: boolean;
  isTransitioning: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
  virtualizer: StudentVirtualizer;
  scrollMargin: number;
  feedRef: RefObject<HTMLDivElement | null>;
  look: RowLook;
  openUsername: string | null;
  onNavigateStudent: (username: string) => void;
  onMessageStudent: (studentId: string) => void;
}

function VirtualizedStudentSurface({
  students,
  totalCount,
  isLoading,
  isTransitioning,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
  virtualizer,
  scrollMargin,
  feedRef,
  look,
  openUsername,
  onNavigateStudent,
  onMessageStudent,
}: VirtualizedStudentSurfaceProps) {
  const virtualItems = virtualizer.getVirtualItems();
  const lastVirtualIndex = virtualItems.at(-1)?.index ?? -1;

  useEffect(() => {
    if (
      isTransitioning ||
      !hasNextPage ||
      isFetchingNextPage ||
      isFetchNextPageError ||
      lastVirtualIndex < students.length - STUDENT_LOAD_AHEAD
    )
      return;

    void fetchNextPage();
  }, [
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isTransitioning,
    lastVirtualIndex,
    students.length,
  ]);

  return (
    <div
      ref={feedRef}
      role="rowgroup"
      aria-busy={isLoading || isTransitioning || isFetchingNextPage}
      className="relative w-full min-w-0"
      style={{ height: `${virtualizer.getTotalSize()}px` }}
    >
      {virtualItems.map((virtualItem) => {
        const student = students[virtualItem.index];
        if (!student) return null;

        return (
          <StudentVirtualRow
            key={student.id}
            student={student}
            dataIndex={virtualItem.index}
            measureElement={virtualizer.measureElement}
            transform={`translateY(${virtualItem.start - scrollMargin}px)`}
            {...look}
            open={student.username === openUsername}
            onNavigateStudent={onNavigateStudent}
            onMessageStudent={onMessageStudent}
          />
        );
      })}
    </div>
  );
}

type VirtualizedStudentListProps = Omit<
  VirtualizedStudentSurfaceProps,
  "virtualizer" | "scrollMargin" | "feedRef"
>;

function WindowVirtualizedStudentList(props: VirtualizedStudentListProps) {
  const feedRef = useRef<HTMLDivElement>(null);
  const scrollMargin = useStudentScrollMargin(
    feedRef,
    true,
    props.students.length,
  );
  const virtualizer = useWindowVirtualizer({
    count: props.students.length,
    estimateSize: () => STUDENT_ROW_ESTIMATE,
    getItemKey: (index) => props.students[index]?.id ?? index,
    initialRect: { width: 1024, height: 768 },
    overscan: STUDENT_ROW_OVERSCAN,
    scrollMargin,
  });

  return (
    <VirtualizedStudentSurface
      {...props}
      feedRef={feedRef}
      scrollMargin={scrollMargin}
      virtualizer={virtualizer}
    />
  );
}

function ScrollportVirtualizedStudentList(props: VirtualizedStudentListProps) {
  const feedRef = useRef<HTMLDivElement>(null);
  const scrollMargin = useStudentScrollMargin(
    feedRef,
    false,
    props.students.length,
  );
  const virtualizer = useVirtualizer({
    count: props.students.length,
    getScrollElement: getApplicationScrollElement,
    estimateSize: () => STUDENT_ROW_ESTIMATE,
    getItemKey: (index) => props.students[index]?.id ?? index,
    initialRect: { width: 1024, height: 768 },
    overscan: STUDENT_ROW_OVERSCAN,
    scrollMargin,
  });

  return (
    <VirtualizedStudentSurface
      {...props}
      feedRef={feedRef}
      scrollMargin={scrollMargin}
      virtualizer={virtualizer}
    />
  );
}

export function StudentsTable({
  students,
  openUsername = null,
  onOpenStudent,
  compact,
  sortBy,
  search,
  totalCount,
  isLoading,
  isTransitioning = false,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
  onNavigatePage,
  setNotice,
  sidebarPreferences,
}: StudentsTableProps) {
  const useWindowScroll = useStudentScrollMode();
  const directChat = useStartDirectChat({
    onNavigatePage,
    onError: (message) => setNotice?.(message),
  });

  const handleMessageStudent = useCallback(
    (studentId: string) => void directChat.openDirectByUserId(studentId),
    [directChat],
  );

  const listProps: VirtualizedStudentListProps = {
    students,
    totalCount,
    isLoading,
    isTransitioning,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
    look: {
      compact,
      sortBy,
      search,
      courseColor: getNavigationIconColor("Courses", sidebarPreferences),
    },
    onNavigateStudent: onOpenStudent,
    openUsername,
    onMessageStudent: handleMessageStudent,
  };

  return (
    <div className="w-full">
      <ElevatedCard as="div" className="overflow-hidden">
        <div
          role="table"
          aria-label="Students list"
          aria-rowcount={totalCount}
          className="@container/students w-full min-w-0"
        >
          {compact ? null : (
            <div
              role="row"
              className={`h-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[0.71875rem] font-semibold tracking-wider text-(--muted) uppercase select-none ${wideColumns}`}
            >
              <div role="columnheader">Learner</div>
              <div role="columnheader" className={contactColumn}>
                Contact
              </div>
              <div role="columnheader">Enrolled Courses</div>
              <div role="columnheader">
                {sortBy === "enrolled"
                  ? "Enrolled"
                  : sortBy === "progress"
                    ? "Progress"
                    : "Joined"}
              </div>
              <span aria-hidden="true" />
            </div>
          )}

          {useWindowScroll ? (
            <WindowVirtualizedStudentList {...listProps} />
          ) : (
            <ScrollportVirtualizedStudentList {...listProps} />
          )}
        </div>
      </ElevatedCard>

      {/* The rows ask for the next page themselves, well before the end. */}
      {isFetchingNextPage || isFetchNextPageError ? (
        <InfiniteListEnd
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          isFetchNextPageError={isFetchNextPageError}
          fetchNextPage={fetchNextPage}
          label="students"
        />
      ) : null}
    </div>
  );
}
