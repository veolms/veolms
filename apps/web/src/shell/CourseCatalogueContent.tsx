import { Suspense, type Dispatch, type SetStateAction } from "react";
import {
  useQueryClient,
  type UseQueryResult,
  type DefinedUseInfiniteQueryResult,
  type InfiniteData,
} from "@tanstack/react-query";
import type { CourseSummary, EnrolledCourse } from "@veolms/contracts";
import { hasStartedCourse } from "@veolms/contracts/learner-home-plan";
import { NeedsInternet } from "../components/NeedsInternet";
import { getVisibleCourses } from "../courses/catalogue";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import type { ToastMessage } from "../ToastNotification";
import type { LearningCourse } from "../StudentPages";
import type { CourseQuickFilterCounts } from "../courses/catalogue";
import { CourseCatalogueLoadingSkeleton } from "../courses/CourseCatalogueSkeleton";
import type {
  Course,
  CourseEnrollmentFilter,
  CourseOpenOptions,
  CourseRole,
  CourseSort,
  CourseStatusFilter,
} from "../courses/catalogue";
import { CATALOGUE_CHUNK_URL_PLACEHOLDER } from "../routing/routeChunkPreloads";
import { ChunkStylesheets } from "../routing/ChunkStylesheets";
import type { NavigateTo } from "../routing/navigation";
import { CATALOGUE_CSS_URLS, CATALOGUE_JS_URLS } from "./academyRouteChunkUrls";
import { CourseCatalogue } from "./academyLazyPages";
import type { ApiError } from "../lib/api-error";
import type { AuthUser } from "../store/auth.store";
import type { useMyCourses } from "../services/courses";
import { useEnrolledCourses } from "../services/enrollments";
import { useWishlist } from "../services/wishlist";

export interface CourseCatalogueContentProps {
  effectiveRole: CourseRole;
  surfaceActiveSection: string;
  isAdmin: boolean;
  activeUser: AuthUser | null | undefined;
  authUserFetched: boolean;
  isLoadingCourses: boolean;
  isCourseCatalogueLoadError: boolean;
  needsCompleteCourseList: boolean;
  completeCourseQuery: UseQueryResult<{ courses: CourseSummary[] }, ApiError>;
  pagedCourseQuery: DefinedUseInfiniteQueryResult<
    InfiniteData<
      { courses: CourseSummary[]; nextCursor?: string | undefined },
      unknown
    >,
    ApiError
  >;
  enrollmentFilter: CourseEnrollmentFilter;
  deletedCoursesQuery: UseQueryResult<
    {
      courses: {
        id: string;
        slug: string;
        title: string;
        status: "draft" | "published" | "archived";
        creatorId: string | null;
        deletedAt: string;
      }[];
      nextCursor: string | null;
    },
    ApiError
  >;
  myCoursesQuery: ReturnType<typeof useMyCourses>;
  initialPublishedCoursePage:
    { courses: CourseSummary[]; nextCursor?: string | undefined } | undefined;
  wishlisted: ReadonlySet<string>;
  quickFilterCounts: CourseQuickFilterCounts;
  handleEnrollmentFilterChange: (filter: CourseEnrollmentFilter) => void;
  statusFilter: CourseStatusFilter;
  setStatusFilter: Dispatch<SetStateAction<CourseStatusFilter>>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  sort: CourseSort;
  setSort: Dispatch<SetStateAction<CourseSort>>;
  visibleCourses: Course[];
  totalCoursesCount: number;
  toggleWishlist: (course: Pick<Course, "id" | "slug">) => void;
  onOpenCourse: (
    course: Course | LearningCourse,
    options?: CourseOpenOptions,
  ) => void;
  prepareCourseEditorEdit: (course: Course) => void;
  courseMenu: string | null;
  setCourseMenu: Dispatch<SetStateAction<string | null>>;
  setNotice: Dispatch<SetStateAction<ToastMessage | null>>;
  onNavigatePage: NavigateTo;
  resetCatalogue: () => void;
  handleDeleteCourse: (course: Course) => Promise<void>;
  handleRestoreCourse: (course: Course) => Promise<void>;
  deletingCourseIds: Set<string>;
}

/** A kept enrolment as a catalogue card: no price, nothing to buy. */
function toOwnCourse(course: EnrolledCourse): Course {
  return {
    id: course.courseId,
    slug: course.courseSlug,
    title: course.courseTitle,
    description: "",
    // Cards show neither.
    level: "Beginner",
    category: "Development",
    sections: course.totalSections,
    lectures: course.totalLessons,
    progress: course.progress,
    started: hasStartedCourse(course),
    enrolled: true,
    duration: "",
    students: 0,
    thumbnail: course.courseThumbnailUrl ?? "",
    lifecycleStatus: "published",
    isApi: true,
    accessExpiresAt: course.accessExpiresAt,
  };
}

export function CourseCatalogueContent({
  effectiveRole,
  surfaceActiveSection,
  isAdmin,
  activeUser,
  authUserFetched,
  isLoadingCourses,
  isCourseCatalogueLoadError,
  needsCompleteCourseList,
  completeCourseQuery,
  pagedCourseQuery,
  enrollmentFilter,
  deletedCoursesQuery,
  myCoursesQuery,
  initialPublishedCoursePage,
  wishlisted,
  quickFilterCounts,
  handleEnrollmentFilterChange,
  statusFilter,
  setStatusFilter,
  search,
  setSearch,
  sort,
  setSort,
  visibleCourses,
  totalCoursesCount,
  toggleWishlist,
  onOpenCourse,
  prepareCourseEditorEdit,
  courseMenu,
  setCourseMenu,
  setNotice,
  onNavigatePage,
  resetCatalogue,
  handleDeleteCourse,
  handleRestoreCourse,
  deletingCourseIds,
}: CourseCatalogueContentProps) {
  const queryClient = useQueryClient();
  // Without the learner's own lists nothing is known about them: a tab made
  // of one said "You haven't joined a course yet" to people who had.
  const isStudent = effectiveRole === "student" && Boolean(activeUser);
  const enrolments = useEnrolledCourses({ enabled: false });
  const wishlist = useWishlist(activeUser?.id);
  const tabList = !isStudent
    ? null
    : enrollmentFilter === "wishlist"
      ? wishlist
      : enrollmentFilter === "enrolled" || enrollmentFilter === "not-enrolled"
        ? enrolments
        : null;
  const isTabUnknown = tabList !== null && tabList.data === undefined;
  const isUnknown = (list: typeof enrolments | typeof wishlist) =>
    isStudent && list.isError && list.data === undefined;
  const knownCounts = {
    ...quickFilterCounts,
    ...(isUnknown(enrolments)
      ? { enrolled: undefined, "not-enrolled": undefined }
      : null),
    ...(isUnknown(wishlist) ? { wishlist: undefined } : null),
  };
  // Without the internet: the learner's own courses, from what was kept.
  // Nothing to buy, since a kept price may be old. A catalogue already on
  // screen when the connection dropped stays.
  const ownOnly =
    !useOnlineStatus() &&
    effectiveRole === "student" &&
    totalCoursesCount === 0;
  const own = enrolments.data?.courses;
  if (ownOnly && !own?.length) return <NeedsInternet />;
  const offlineCourses = ownOnly
    ? getVisibleCourses((own ?? []).map(toOwnCourse), {
        wishlisted,
        role: effectiveRole,
        enrollmentFilter: "all",
        statusFilter,
        search,
        sort,
      })
    : null;

  // prettier-ignore
  return (
    <Suspense
      fallback={<CourseCatalogueLoadingSkeleton role={effectiveRole} />}
    >
      {/* See the guest-home modulepreload note: without this, an early
            state update makes React drop the prerendered catalogue for the
            skeleton fallback — a full-viewport layout shift. The chunk's
            stylesheets are linked so prerendered markup paints styled. */}
      <link rel="modulepreload" href={CATALOGUE_CHUNK_URL_PLACEHOLDER} />
      {CATALOGUE_JS_URLS.map((href) => (
        <link key={href} rel="modulepreload" href={href} />
      ))}
      <ChunkStylesheets hrefs={CATALOGUE_CSS_URLS} />
      <CourseCatalogue
        ownOnly={ownOnly}
        activeSection={surfaceActiveSection}
        role={effectiveRole}
        isAdmin={isAdmin}
        signedOut={authUserFetched && !activeUser}
        isLoading={
          !ownOnly && (isLoadingCourses || (isTabUnknown && tabList.isFetching))
        }
        hasLoadError={
          !ownOnly &&
          (isCourseCatalogueLoadError || (isTabUnknown && tabList.isError))
        }
        onRetryLoad={() => {
          if (effectiveRole === "student") {
            void queryClient.refetchQueries({
              type: "active",
              predicate: ({ state }) => state.status === "error",
            });
          } else if (enrollmentFilter === "bin") {
            void deletedCoursesQuery.refetch();
          } else {
            void myCoursesQuery.refetch();
          }
        }}
        preloadFirstCourseImage={Boolean(initialPublishedCoursePage)}
        wishlisted={wishlisted}
        quickFilterCounts={knownCounts}
        enrollmentFilter={ownOnly ? "all" : enrollmentFilter}
        onEnrollmentFilterChange={handleEnrollmentFilterChange}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        search={search}
        onSearchChange={setSearch}
        sort={sort}
        onSortChange={setSort}
        visibleCourses={offlineCourses ?? visibleCourses}
        totalCoursesCount={own && ownOnly ? own.length : totalCoursesCount}
        hasNextPage={
          !ownOnly &&
          !needsCompleteCourseList &&
          pagedCourseQuery.hasNextPage
        }
        isFetchingNextPage={pagedCourseQuery.isFetchingNextPage}
        onLoadMore={() => void pagedCourseQuery.fetchNextPage()}
        loadMoreFailed={pagedCourseQuery.isFetchNextPageError}
        onWishlist={toggleWishlist}
        onOpenCourse={onOpenCourse}
        onEditIntent={prepareCourseEditorEdit}
        courseMenu={courseMenu}
        setCourseMenu={setCourseMenu}
        setNotice={setNotice}
        onNavigatePage={onNavigatePage}
        onResetCatalogue={resetCatalogue}
        onDeleteCourse={handleDeleteCourse}
        onRestoreCourse={handleRestoreCourse}
        deletingCourseIds={deletingCourseIds}
      />
    </Suspense>
  );
}
