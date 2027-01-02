import { focusAfterClear } from "../lib/focusAfterClear";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  isItemStillOpen,
  useItemNavigate,
} from "../navigation/useItemNavigate";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type { NavigateTo } from "../routing/navigation";
import { useCompactList } from "../coupons/useCompactList";
import { getNavigationIconColor } from "../shell/navigation";
import type { SidebarPreferences } from "../settings/settingsPreferences";
import { usePageSearchShortcut } from "../hooks/usePageSearchShortcut";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { useCapabilities } from "../services/authorization";
import { useCourseOptions } from "../services/courses";
import { useStudents } from "../services/students";
import { StudentsTable } from "./StudentsTable";
import { MAX_STUDENT_COURSES } from "@veolms/contracts";
import { StudentFiltersBar } from "./StudentFiltersBar";
import { StudentStats } from "./StudentStats";
import { useStudentsFilter } from "./useStudentsFilter";
import { StudentsTableSkeleton } from "./StudentsTableSkeleton";
import { ElevatedCard } from "../components/ElevatedCard";
import { withKeepScroll } from "../shell/applicationScroll";
import { SidePanel } from "../components/SidePanel";
import { StudentDetails } from "./StudentDetails";

const AddStudentPanel = lazy(() =>
  import("./AddStudentPanel").then((module) => ({
    default: module.AddStudentPanel,
  })),
);

const NEW = "new";
/** What the panel has in the address beside the path. */
const OWN = ["student"];
/** No username has a colon. */
const NEW_STUDENT_ID = "student:new";

export interface StudentsPageProps {
  /** The student open in the panel (`/students/<username>`). */
  openUsername?: string | null;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
  sidebarPreferences?: SidebarPreferences | null;
}

export function StudentsPage({
  openUsername = null,
  onNavigatePage,
  setNotice,
  sidebarPreferences,
}: StudentsPageProps) {
  const navigateItem = useItemNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { can, isFetched: rightsKnown } = useCapabilities();
  const canSeePayments = can("billing.read");
  const canSeeDeactivated = can("student.deactivate") || can("student.delete");
  const canAddStudents = can("student.create");
  // In the query, as any word after /students/ can be a username.
  const addingStudent =
    canAddStudents && !openUsername && searchParams.get("student") === NEW;
  const showAdding = (adding: boolean) => {
    const query = new URLSearchParams(window.location.search);
    if (adding) query.set("student", NEW);
    else query.delete("student");
    navigateItem(
      { pathname: "/students", search: query.toString() },
      {
        open: openUsername !== null || addingStudent,
        closes: !adding,
        own: OWN,
      },
    );
  };

  // A course card's "Manage Students" link arrives with ?course=<id>. The
  // titles are asked for when the filter is reached for, or one is chosen.
  const [coursesWanted, setCoursesWanted] = useState(false);
  const chosenInAddress = Boolean(searchParams.get("course"));
  const { data: coursesData, isLoading: coursesLoading } = useCourseOptions({
    enabled: coursesWanted || chosenInAddress,
  });
  const courseRecords = coursesData?.courses;
  const courseIds = useMemo(
    () => courseRecords?.map((course) => course.id),
    [courseRecords],
  );
  const {
    filters,
    query: queryFilter,
    search: searchText,
    setSearch,
    setFilters,
    clearAll,
    narrowed,
    tooManyCourses,
  } = useStudentsFilter({
    openUsername,
    courseIds,
    // Until the rights are here the address is believed.
    showsType: !rightsKnown || canSeePayments,
    showsDeactivated: !rightsKnown || canSeeDeactivated,
  });
  const { ref: listRef, filterBarRef, compact } = useCompactList();

  const {
    data,
    isLoading,
    isError,
    hasNextPage = false,
    isFetchingNextPage,
    isFetchNextPageError,
    isFetching,
    isPlaceholderData,
    fetchNextPage,
    refetch,
  } = useStudents(queryFilter);

  usePageSearchShortcut("students-search-input");
  const clearFromButton = () => {
    focusAfterClear("students-search-input");
    clearAll();
  };

  const students = useMemo(() => {
    return data?.pages.flatMap((page) => page.students) || [];
  }, [data?.pages]);

  // The server counts all that match, and everybody, with the first page.
  const totals = data?.pages[0]?.totals;
  const matchingCount = data?.pages[0]?.totalCount;
  const totalCount = matchingCount ?? students.length;

  // The search stays in the address throughout: taken from what was typed, as
  // a press right after typing comes before the address has the new one.
  const showStudent = (username: string | null) => {
    const query = new URLSearchParams(window.location.search);
    // "Add student" gives way to the student opened.
    query.delete("student");
    const typed = searchText.trim();
    if (typed) query.set("q", typed);
    else query.delete("q");
    navigateItem(
      {
        pathname: username
          ? `/students/${encodeURIComponent(username)}`
          : "/students",
        search: query.toString(),
      },
      {
        open: openUsername !== null || addingStudent,
        closes: username === null,
        own: OWN,
      },
    );
  };
  // For a student whose adding ends after the filters have changed.
  const latestShow = useRef(showStudent);
  useEffect(() => {
    latestShow.current = showStudent;
  });
  const openIndex = students.findIndex(
    (student) => student.username === openUsername,
  );
  // What a next page still loading is checked against; none once left.
  const latestView = useRef<{
    openUsername: string | null;
    filters: string;
  } | null>(null);
  const filtersNow = JSON.stringify(queryFilter);
  useEffect(() => {
    latestView.current = { openUsername, filters: filtersNow };
    return () => {
      latestView.current = null;
    };
  });
  const stepTo = (index: number) => {
    const student = students[index];
    if (student) showStudent(student.username);
    else if (index === students.length && !isFetchingNextPage)
      // Past the last loaded one: the next page first.
      void fetchNextPage().then(({ data: loaded }) => {
        // Closed, another one opened, or the filters changed meanwhile.
        const current = latestView.current;
        if (
          current?.openUsername !== openUsername ||
          current.filters !== filtersNow
        )
          return;
        const next = loaded?.pages.flatMap((page) => page.students)[index];
        if (next) showStudent(next.username);
      });
  };

  return (
    <div
      className="@container/students-page flex w-full min-w-0 flex-col"
      aria-labelledby="students-page-title"
    >
      <header className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5">
        <h1
          id="students-page-title"
          className="m-0 flex min-w-0 items-center gap-3 text-[clamp(1.8rem,2.4vw,2.15rem)] leading-tight font-bold tracking-[-0.035em] text-(--text) @max-[340px]/students-page:gap-2 @max-[340px]/students-page:text-2xl"
        >
          <Users
            size={32}
            weight="fill"
            aria-hidden="true"
            className="shrink-0 @max-[340px]/students-page:size-6"
            style={{
              color: getNavigationIconColor("Students", sidebarPreferences),
            }}
          />
          Students
        </h1>
        {canAddStudents ? (
          <button
            type="button"
            onClick={() => showAdding(true)}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-(--accent) px-4 text-sm! font-semibold! text-(--on-accent) transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) @max-[340px]/students-page:gap-1.5 @max-[340px]/students-page:px-3"
          >
            <UserPlus size={18} weight="bold" className="shrink-0" />
            <span>Add student</span>
          </button>
        ) : null}
        <p className="col-span-full m-0 text-[0.88rem] leading-6 text-(--muted) @max-[640px]/students-page:hidden">
          Review learners, access, and progress across your academy.
        </p>
      </header>

      <StudentStats totals={totals} sidebarPreferences={sidebarPreferences} />

      <div ref={listRef} className="w-full min-w-0">
        <StudentFiltersBar
          ref={filterBarRef}
          compact={compact}
          searchQuery={searchText}
          onSearchChange={setSearch}
          filters={filters}
          onChange={setFilters}
          courses={courseRecords ?? []}
          coursesLoading={coursesLoading}
          onCoursesWanted={() => setCoursesWanted(true)}
          showsType={canSeePayments}
          showsDeactivated={canSeeDeactivated}
          matchingCount={matchingCount}
          totalCount={totals?.learnersCount}
          narrowed={narrowed}
          onClear={clearFromButton}
        />
        {tooManyCourses ? (
          <p role="status" className="m-0 mt-2 text-xs text-(--muted)">
            At most {MAX_STUDENT_COURSES} courses can be filtered at once. The
            first {MAX_STUDENT_COURSES} chosen are used.
          </p>
        ) : null}

        <main className="mt-4 w-full min-w-0" aria-label="Students List">
          {isLoading ? (
            <StudentsTableSkeleton />
          ) : isError && !data ? (
            <ElevatedCard
              as="div"
              className="flex flex-col items-center justify-center p-12 text-center"
            >
              <WarningCircle size={36} className="mb-3 text-rose-400" />
              <h3 className="text-base font-semibold text-(--text)">
                Unable to load students
              </h3>
              <p className="mt-1 max-w-sm text-xs text-(--muted)">
                Check your connection and try again.
              </p>
              <button
                type="button"
                onClick={() => refetch()}
                className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-(--accent) px-4 py-2 text-xs font-semibold text-(--on-accent) hover:opacity-90"
              >
                <ArrowCounterClockwise size={14} />
                <span>Retry</span>
              </button>
            </ElevatedCard>
          ) : students.length > 0 ? (
            <StudentsTable
              students={students}
              openUsername={openUsername}
              // Pressed again, the open one closes.
              onOpenStudent={(username) =>
                showStudent(
                  username === openUsername && isItemStillOpen("/students")
                    ? null
                    : username,
                )
              }
              compact={compact}
              sortBy={filters.sortBy}
              search={queryFilter.search ?? ""}
              totalCount={totalCount}
              isLoading={isLoading}
              isTransitioning={
                isPlaceholderData || (isFetching && !isFetchingNextPage)
              }
              hasNextPage={hasNextPage}
              isFetchingNextPage={isFetchingNextPage}
              isFetchNextPageError={isFetchNextPageError}
              fetchNextPage={fetchNextPage}
              onNavigatePage={onNavigatePage}
              setNotice={setNotice}
              sidebarPreferences={sidebarPreferences}
            />
          ) : (
            <ElevatedCard
              as="div"
              className="flex flex-col items-center justify-center p-12 text-center"
            >
              <h3 className="text-base font-semibold text-(--text)">
                No students found
              </h3>
              <p className="mt-1 max-w-sm text-sm leading-relaxed text-(--muted)">
                {narrowed
                  ? "Try another word, or clear the filters."
                  : "There are no students in your academy yet."}
              </p>
              {narrowed ? (
                <button
                  type="button"
                  onClick={clearFromButton}
                  className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-(--accent) px-4 py-2.5 text-xs font-semibold text-(--on-accent) hover:opacity-90"
                >
                  Clear filters
                </button>
              ) : null}
            </ElevatedCard>
          )}
        </main>
      </div>

      <SidePanel
        itemId={addingStudent ? NEW_STUDENT_ID : openUsername}
        noun="student"
        storageKey="veolms-student-panel-width"
        onClose={() => (addingStudent ? showAdding(false) : showStudent(null))}
        onReopen={(id) =>
          id === NEW_STUDENT_ID ? showAdding(true) : showStudent(id)
        }
        onTablet="narrow"
        step={
          addingStudent
            ? undefined
            : {
                hasPrev: openIndex > 0,
                hasNext:
                  openIndex >= 0 &&
                  (openIndex < students.length - 1 || hasNextPage),
                onPrev: () => stepTo(openIndex - 1),
                onNext: () => stepTo(openIndex + 1),
              }
        }
      >
        {addingStudent ? (
          <Suspense fallback={null}>
            <AddStudentPanel
              canGrantCourses={can("student.access.manage")}
              onOpen={(student) => latestShow.current(student.username)}
              onCreated={(student) =>
                setNotice?.(
                  student.welcomeEmailSent
                    ? `${student.displayName} was added. We emailed ${student.email} how to sign in.`
                    : `${student.displayName} was added, but the welcome email could not be sent. They can still sign in with ${student.email}.`,
                )
              }
            />
          </Suspense>
        ) : openUsername ? (
          <StudentDetails
            key={openUsername}
            username={openUsername}
            outsideList={!isLoading && !hasNextPage && openIndex < 0}
            onNavigatePage={onNavigatePage}
            setNotice={setNotice}
            onDeleted={() => latestShow.current(null)}
          />
        ) : null}
      </SidePanel>
    </div>
  );
}
