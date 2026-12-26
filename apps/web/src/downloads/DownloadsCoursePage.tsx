import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import type { OfflineLesson, OfflineLibraryPagesProps } from "@veolms/web-core";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import { ToastNotification, type ToastMessage } from "../ToastNotification";
import { FilterChips } from "../components/FilterChips";
import { useAddressFilters } from "../components/useAddressFilters";
import { CourseCatalogueEmptyMessage } from "../courses/CourseCatalogueEmptyMessage";
import { CourseOverviewCurriculum } from "../courses/overview/CourseOverviewCurriculum";
import {
  CourseOverviewHero,
  overviewColumnClasses,
} from "../courses/overview/CourseOverviewHero";
import {
  overviewBandColumnClasses,
  overviewColumnUnderHeroClasses,
  overviewPageContainerClasses,
  overviewTwoColumnClasses,
} from "../courses/overview/overviewStyles";
import { getCoursePlayerPath } from "../learning/coursePlayerNavigation";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { DeviceBand } from "./DeviceBand";
import type { DeviceCourse } from "./deviceCourse";
import {
  errorText,
  formatDeviceBytes,
  lessonWord,
  readyCount,
  offlineNotice,
  totalBytes,
} from "./downloadText";
import {
  LessonCopyDetail,
  LessonCopyMenu,
  LessonPluginActions,
  type LessonCopyActions,
} from "./lessonDownloadParts";
import { useDeviceCourses } from "./useDeviceLibrary";

const LIST_PATH = "/downloads";

/** One course's kept lessons, laid out as its course page is. */
export function DownloadsCoursePage({
  library,
  courseSlug,
}: OfflineLibraryPagesProps & { courseSlug: string }) {
  const navigate = useNavigate();
  const { courses, loading, loaded, lessons } = useDeviceCourses(library);
  const online = useOnlineStatus();
  const course = courses.find((entry) => entry.slug === courseSlug);
  const kept = lessons.some((lesson) => lesson.courseSlug === courseSlug);

  // The course's last kept lesson was removed: back to the list.
  const wasKept = useRef<string | null>(null);
  useEffect(() => {
    if (kept) wasKept.current = courseSlug;
    else if (loaded && wasKept.current === courseSlug) {
      wasKept.current = null;
      void navigate(LIST_PATH, { replace: true });
    }
  }, [courseSlug, kept, loaded, navigate]);

  if (course) {
    return (
      // Made anew when the outline arrives: which sections start open
      // depends on it.
      <DeviceCoursePage
        key={`${courseSlug}:${course.outlined}`}
        library={library}
        course={course}
      />
    );
  }
  if (loading || kept) {
    return (
      <div className="min-h-90" aria-busy="true">
        <span className="sr-only">Loading your downloads</span>
      </div>
    );
  }
  return (
    <CourseCatalogueEmptyMessage
      copy={{
        Icon: DownloadSimple,
        title: "No downloads yet",
        body: "Open a lesson's menu and press Download to watch it here without the internet.",
        // Offline it would only lead back here.
        action: online
          ? {
              label: "Go to Courses",
              onClick: () => void navigate("/courses"),
            }
          : undefined,
      }}
    />
  );
}

function DeviceCoursePage({
  library,
  course: device,
}: Pick<OfflineLibraryPagesProps, "library"> & { course: DeviceCourse }) {
  const { slug, course, sections, rows, copies, playNumber } = device;
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const [{ type }, setAddress] = useAddressFilters(["type"]);
  const onDeviceOnly = type === "device";
  // Sections with downloads start open.
  const [openSections, setOpenSections] = useState<ReadonlySet<number>>(
    () =>
      new Set(
        sections.flatMap((section, index) =>
          section.lessons.some(([number]) => rows.get(number)?.copy)
            ? [index]
            : [],
        ),
      ),
  );
  const [menu, setMenu] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{
    ids: string[];
    title: string;
    message: string;
  } | null>(null);
  const [notice, setNotice] = useState<ToastMessage | null>(null);

  const report = (error: unknown) => setNotice(errorText(error));
  const actions: LessonCopyActions = {
    pause: (copy) => library.pause(copy.id),
    resume: (copy) => void library.resume(copy.id).catch(report),
    renew: (copy) => void library.renew(copy.id).catch(report),
    remove: (copy: OfflineLesson) =>
      setRemoving({
        ids: [copy.id],
        title: "Remove download?",
        message: `Remove “${copy.lessonTitle}” from this device? You can download it again.`,
      }),
  };
  const open = (lessonNumber: number) =>
    void navigate(getCoursePlayerPath(slug, lessonNumber));
  const goToList = () => void navigate(LIST_PATH);
  const onDevice = readyCount(copies);
  const hasCopy = (number: number) => Boolean(rows.get(number)?.copy);

  return (
    <div
      data-course-overview
      className={`flex w-full flex-col text-(--text) ${overviewPageContainerClasses}`}
    >
      <CourseOverviewHero
        placement="edge"
        title={course.title}
        shortDescription={device.shortDescription}
        sections={course.sections}
        lessons={course.lectures}
        duration={course.duration}
        thumbnail={course.thumbnail}
        onBack={goToList}
        backHref={LIST_PATH}
        backLabel="Downloads"
        preview={
          playNumber === null
            ? undefined
            : {
                kind: "open",
                onOpen: () => open(playNumber),
                disabled: false,
              }
        }
      />
      <div
        className={`${overviewColumnClasses} ${overviewColumnUnderHeroClasses} ${overviewTwoColumnClasses}`}
        data-fixed-radius
      >
        <div className={overviewBandColumnClasses}>
          <DeviceBand
            onDevice={onDevice}
            total={course.lectures}
            size={formatDeviceBytes(totalBytes(copies))}
            offlineText={online ? null : offlineNotice(copies)}
            onRemoveAll={() =>
              setRemoving({
                ids: copies.map((copy) => copy.id),
                title: "Remove all downloads?",
                message: `Remove the ${copies.length} downloaded ${lessonWord(copies.length)} of this course from this device? You can download them again.`,
              })
            }
          />
        </div>
        <CourseOverviewCurriculum
          courseSections={sections}
          openSections={openSections as Set<number>}
          onToggleSection={(index) =>
            setOpenSections((current) => {
              const next = new Set(current);
              if (!next.delete(index)) next.add(index);
              return next;
            })
          }
          onExpandAll={(count) =>
            setOpenSections(new Set(Array.from({ length: count }, (_, i) => i)))
          }
          onCollapseAll={() => setOpenSections(new Set())}
          onSelectLesson={(number) => {
            const row = rows.get(number);
            if (row) open(row.openNumber);
          }}
          extras={{
            showAllSections: true,
            toolbar: (
              <FilterChips
                ariaLabel="Lessons shown"
                value={onDeviceOnly ? "device" : "all"}
                onChange={(value) =>
                  setAddress({ type: value === "device" ? value : "" })
                }
                items={[
                  { id: "all", label: "All lessons" },
                  { id: "device", label: "On this device" },
                ]}
                className="py-1"
              />
            ),
            sectionHidden: (section) =>
              onDeviceOnly &&
              !section.lessons.some(([number]) => hasCopy(number)),
            sectionFact: (section) => {
              const count = section.lessons.filter(
                ([number]) => rows.get(number)?.copy?.state === "ready",
              ).length;
              return count ? `${count} on this device` : null;
            },
            lesson: (number) => {
              const row = rows.get(number);
              if (!row) return {};
              const { copy, title } = row;
              if (!copy) {
                return {
                  hidden: onDeviceOnly,
                  unavailable: !online,
                  aside: online ? (
                    <LessonPluginActions
                      courseKey={slug}
                      lessonNumber={row.openNumber}
                      displayNumber={number}
                      lessonTitle={title}
                      contentType={row.contentType}
                    />
                  ) : null,
                };
              }
              return {
                disabled: !online && !copy.playable,
                detail: (
                  <LessonCopyDetail {...{ copy, title, online, actions }} />
                ),
                aside: (
                  <LessonCopyMenu
                    {...{ copy, title, online, actions }}
                    open={menu === copy.id}
                    onOpenChange={(next) => setMenu(next ? copy.id : null)}
                  />
                ),
              };
            },
          }}
        />
      </div>

      <ConfirmDeleteModal
        isOpen={removing !== null}
        title={removing?.title}
        message={removing?.message}
        confirmLabel="Remove"
        onConfirm={() => {
          if (!removing) return;
          library.remove(removing.ids).catch(report);
          setRemoving(null);
        }}
        onClose={() => setRemoving(null)}
      />
      <ToastNotification message={notice} onDismiss={() => setNotice(null)} />
    </div>
  );
}
