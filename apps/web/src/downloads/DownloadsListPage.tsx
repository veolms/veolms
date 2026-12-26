import { CloudSlashIcon as CloudSlash } from "@phosphor-icons/react/CloudSlash";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import type { OfflineLibraryPagesProps } from "@veolms/web-core";
import { useState } from "react";
import { useNavigate } from "react-router";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import { ExpandableSearch } from "../ExpandableSearch";
import { ToastNotification, type ToastMessage } from "../ToastNotification";
import { courseSurfaceElevation } from "../components/cardElevation";
import {
  useAddressFilters,
  useSearchBox,
} from "../components/useAddressFilters";
import { CourseCard } from "../courses/CourseCard";
import {
  CourseCatalogueEmptyMessage,
  type EmptyStateCopy,
} from "../courses/CourseCatalogueEmptyMessage";
import {
  CourseCatalogueLoadingSkeleton,
  getCourseCatalogueGridClasses,
} from "../courses/CourseCatalogueSkeleton";
import { raisedSearchField } from "../courses/raisedSearchField";
import { fuzzyMatches } from "../lib/fuzzySearch";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { getCoursePlayerPath } from "../learning/coursePlayerNavigation";
import type { DeviceCourse } from "./deviceCourse";
import {
  describeCourseCopies,
  errorText,
  formatDeviceBytes,
  offlineNotice,
  totalBytes,
} from "./downloadText";
import { useDeviceCourses } from "./useDeviceLibrary";

/** Search is offered once the list is longer than this. */
const SEARCH_FROM_COURSES = 7;

/**
 * The courses kept on this device, looking as the Courses page does. The
 * phone's cards run edge to edge, as they do there.
 */
export function DownloadsListPage({
  library,
  children,
}: OfflineLibraryPagesProps) {
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const { courses, loading, loaded, lessons } = useDeviceCourses(library);
  const [{ q }, setAddress] = useAddressFilters(["q"]);
  const search = useSearchBox(q, (text) => setAddress({ q: text }));
  const [searchOpen, setSearchOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [removing, setRemoving] = useState<DeviceCourse | null>(null);
  const [notice, setNotice] = useState<ToastMessage | null>(null);

  const searchable = courses.length >= SEARCH_FROM_COURSES;
  const query = searchable ? search.text.trim().toLowerCase() : "";
  const shown = query
    ? courses.filter(({ course }) =>
        fuzzyMatches(query, course.title, course.description),
      )
    : courses;
  const bytes = totalBytes(courses.flatMap((entry) => entry.copies));
  const goTo = (path: string) => void navigate(path);

  const emptyCopy: EmptyStateCopy | null = !library.supported
    ? {
        Icon: CloudSlash,
        title: "Downloads don't work in this browser",
        body: "Try the latest Chrome, Edge, Firefox or Safari.",
      }
    : loading
      ? null
      : !courses.length
        ? {
            Icon: DownloadSimple,
            title: "No downloads yet",
            body: "Open a lesson's menu and press Download to watch it here without the internet.",
            // Offline it would only lead back here.
            action: online
              ? { label: "Go to Courses", onClick: () => goTo("/courses") }
              : undefined,
          }
        : !shown.length
          ? {
              Icon: MagnifyingGlass,
              title: `Nothing matches “${search.text.trim()}”`,
              body: "Check the spelling, or try a shorter or more general word.",
              action: {
                label: "Clear search",
                onClick: () => search.type(""),
              },
            }
          : null;

  const heading = (
    <div className="min-w-0 min-[900px]:order-1 min-[900px]:flex-1">
      <h1 className="text-[clamp(1.8rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] text-(--text)">
        Downloads
      </h1>
      <p className="mt-1.5 text-[0.88rem] leading-6 text-(--muted)">
        {courses.length
          ? `Watch these lessons without the internet · ${formatDeviceBytes(bytes)} on this device`
          : "Watch lessons without the internet."}
      </p>
    </div>
  );

  return (
    <section
      aria-label="Downloads"
      className={`mx-auto w-full max-w-[1800px] max-[640px]:-mx-(--application-page-inline-gutter) max-[640px]:w-[calc(100%_+_2_*_var(--application-page-inline-gutter))] max-[640px]:max-w-none ${courseSurfaceElevation} ${raisedSearchField}`}
    >
      <header className="relative flex flex-col gap-4 border-b border-(--border) max-[640px]:border-b-0 max-[640px]:px-(--application-page-inline-gutter) min-[640px]:pb-4 min-[900px]:flex-row min-[900px]:items-center min-[900px]:gap-3">
        {searchable ? (
          <ExpandableSearch
            inputId="downloads-search-input"
            fieldId="downloads-search"
            label="Search downloads"
            placeholder="Search downloads..."
            value={search.text}
            onValueChange={search.type}
            open={searchOpen}
            onOpenChange={setSearchOpen}
            persistentDesktop
            clearOnBack
          >
            {heading}
          </ExpandableSearch>
        ) : (
          heading
        )}
      </header>

      {online || !loaded ? null : (
        <p
          role="status"
          className="mt-4 flex items-center gap-2 text-[0.85rem] font-medium text-(--text) max-[640px]:px-(--application-page-inline-gutter)"
        >
          <CloudSlash size={18} className="shrink-0" aria-hidden="true" />
          {offlineNotice(lessons)}
        </p>
      )}

      {emptyCopy ? (
        <CourseCatalogueEmptyMessage copy={emptyCopy} />
      ) : loading ? (
        <CourseCatalogueLoadingSkeleton role="student" />
      ) : (
        <div className="mt-4 min-[640px]:mt-6" data-course-catalogue-grid>
          <div className={getCourseCatalogueGridClasses("student")}>
            {shown.map((entry, index) => {
              const { course, slug, playNumber } = entry;
              const href = `/downloads/${encodeURIComponent(slug)}`;
              return (
                <CourseCard
                  key={slug}
                  course={course}
                  role="student"
                  wishlisted={false}
                  onWishlist={() => undefined}
                  onOpen={() => undefined}
                  onExplore={() =>
                    goTo(`/courses/${encodeURIComponent(slug)}/overview`)
                  }
                  onNavigatePage={goTo}
                  menuOpen={menu === course.id}
                  setMenuOpen={setMenu}
                  setNotice={setNotice}
                  imagePriority={index < 2}
                  deviceCopy={{
                    href,
                    summary: describeCourseCopies(
                      entry.copies,
                      course.lectures,
                    ),
                    onPlay: () =>
                      goTo(
                        playNumber === null
                          ? href
                          : getCoursePlayerPath(slug, playNumber),
                      ),
                    onRemove: () => setRemoving(entry),
                  }}
                />
              );
            })}
          </div>
        </div>
      )}

      {children ? (
        <div className="mt-6 max-[640px]:px-(--application-page-inline-gutter)">
          {children}
        </div>
      ) : null}

      <ConfirmDeleteModal
        isOpen={removing !== null}
        title="Remove downloads?"
        message={
          removing
            ? `Remove the downloaded lessons of “${removing.course.title}” from this device? You can download them again.`
            : undefined
        }
        confirmLabel="Remove"
        onConfirm={() => {
          if (!removing) return;
          library
            .remove(removing.copies.map((copy) => copy.id))
            .catch((error: unknown) => setNotice(errorText(error)));
          setRemoving(null);
        }}
        onClose={() => setRemoving(null)}
      />
      <ToastNotification message={notice} onDismiss={() => setNotice(null)} />
    </section>
  );
}
