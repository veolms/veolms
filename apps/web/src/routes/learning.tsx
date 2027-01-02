import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  useLocation,
  useMatches,
  useNavigate,
  useNavigation,
  useOutletContext,
  useParams,
} from "react-router";
import type { CourseLesson } from "@veolms/contracts";
import type { Route } from "./+types/learning";
import {
  getLearningPlaybackRequestMetadata,
  LEARNING_COURSE_SLUG_META_NAME,
  LEARNING_LESSON_NUMBER_META_NAME,
  LEARNING_LESSON_NO_VIDEO_META_NAME,
  isRememberedWithoutVideo,
  lessonKindHasNoVideo,
  noteLessonsWithoutVideo,
  rememberLessonsWithoutVideo,
} from "../learning/learningHlsBootstrap";
import { findCurriculumLesson } from "../learning/staticLessonPage";
import { NeedsInternet } from "../components/NeedsInternet";
import { OfflineLine } from "../components/OfflineLine";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { resolveLessonIdentifier } from "../learning/courseContent";
import { LEARNING_PLAYER_HOST_CHUNK_URL_PLACEHOLDER } from "../routing/routeChunkPreloads";
import { LEARNING_PLAYER_HOST_JS_URLS } from "../shell/academyRouteChunkUrls";
// Imported with the route, not lazily: a lesson page is built with the
// workspace drawn, and the route's code is loaded before the page hydrates,
// so the built page is hydrated as it is and its stylesheets are linked in
// the document's head. Loaded lazily, the workspace was not there when the
// page hydrated: the page painted it unstyled, dropped it for the loading
// placeholder, then drew it again.
import { LearningWorkspace } from "../learning/LearningWorkspace";
import {
  type CoursePlayerView,
  getCoursePlayerNote,
  getCoursePlayerPath,
  getCoursePlayerThread,
  getCoursePlayerThreadLink,
  getCoursePlayerStart,
  getCoursePlayerView,
  getStoredCourseLesson,
  getStoredCourseLessonId,
  migrateCoursePlayerSessionKey,
  upsertCoursePlayerSessionFromRoute,
} from "../learning/coursePlayerNavigation";
import {
  askLessonStart,
  forgetAskedStartOfOtherLessons,
  getLessonMediaKey,
} from "../learning/askedLessonStart";
import {
  getLearningReturnLocation,
  getLearningReturnLocationServerSnapshot,
  subscribeToLearningReturnLocation,
} from "../learning/learningReturnLocation";
import {
  getCourseDocumentTitle,
  getRouteMeta,
} from "../routing/routeDescriptors";
import { useDocumentTitle } from "../routing/useDocumentTitle";
import {
  buildLoginPath,
  keepLoginDialogOpen,
  stripLoginDialogParams,
} from "../routing/routeAccess";
import { useCurrentUser } from "../services/auth";
import { useLearningProgressResumeContext } from "../services/learning-progress";
import { useLearningCourse } from "../learning/useLearningCourse";
import { staticCurriculumUrl } from "../courses/staticCurriculum";
import type { AcademyStaticPageData } from "./academyStaticPageData";
import { withKeepScroll } from "../shell/applicationScroll";
import { useAuthStore, useRememberedAccount } from "../store/auth.store";
import type { AcademyOutletContext } from "./academy-layout";
import type { LearningMiniPlayerRequest } from "../learning/player/learningMiniPlayerTypes";
import { getVideoPlaybackApiOrigin } from "../learning/videoPlaybackBootstrap";
import { useMyQuizAssignments } from "../services/quizzes";
import { LessonEditorTargetContext } from "../learning/lessonEditorTarget";

export function meta({ location, matches, params }: Route.MetaArgs) {
  const descriptors = Object.entries(
    getRouteMeta("learning", params, location.pathname, matches),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
  const requestMetadata = getLearningPlaybackRequestMetadata(params);
  const safeMetadata = requestMetadata
    ? [
        {
          name: LEARNING_COURSE_SLUG_META_NAME,
          content: requestMetadata.courseSlug,
        },
        {
          name: LEARNING_LESSON_NUMBER_META_NAME,
          content: String(requestMetadata.lessonNumber),
        },
        ...(builtLessonHasNoVideo(matches, requestMetadata.lessonNumber)
          ? [{ name: LEARNING_LESSON_NO_VIDEO_META_NAME, content: "1" }]
          : []),
      ]
    : [];
  return [...descriptors, ...safeMetadata, ...curriculumPreload(matches)];
}

/** Whether the lesson this page was built for has no video (see the meta). */
function builtLessonHasNoVideo(
  matches: Route.MetaArgs["matches"],
  lessonNumber: number,
): boolean {
  const seed = (
    matches.find((match) => match?.id === "root")?.loaderData as
      AcademyStaticPageData | null | undefined
  )?.lessonPage;
  if (!seed || seed.lessonNumber !== lessonNumber) return false;
  return lessonKindHasNoVideo(
    findCurriculumLesson(seed.curriculum, lessonNumber)?.contentType,
  );
}

/**
 * A page built for a lesson asks for its course's curriculum file as soon as
 * the document is read, beside the app's code rather than after it: the
 * lessons of the other sections are in it. The request is the one the page
 * makes (`getStaticCurriculum`), so it is downloaded once.
 */
function curriculumPreload(matches: Route.MetaArgs["matches"]) {
  const seed = (
    matches.find((match) => match?.id === "root")?.loaderData as
      AcademyStaticPageData | null | undefined
  )?.lessonPage;
  if (!seed) return [];
  return [
    {
      tagName: "link",
      rel: "preload",
      as: "fetch",
      crossOrigin: "anonymous",
      href: staticCurriculumUrl(
        seed.curriculum.course.slug,
        seed.curriculum.version,
      ),
    },
  ];
}

export function links() {
  const apiOrigin = getVideoPlaybackApiOrigin();
  return apiOrigin
    ? // No crossOrigin: the API is called with the session cookie, and a
      // connection opened as anonymous is not reused for those calls.
      [{ rel: "preconnect", href: apiOrigin }]
    : [];
}

/** How long the course's address waits to learn its lesson's number. */
const STORED_LESSON_WAIT_MS = 8_000;

/**
 * Back was pressed, but the router has not said so yet. Changing this lesson's
 * address now would bring the learner back into the lesson.
 */
const isBackJustPressed = (pathname: string): boolean =>
  window.location.pathname !== pathname;

const isDiscussionsReturnPath = (returnPath: string): boolean => {
  const pathname =
    new URL(returnPath, "https://procodrr.local").pathname.replace(
      /\/+$/,
      "",
    ) || "/";
  return pathname === "/discussions" || pathname.startsWith("/discussions/");
};

export default function LearningRoute() {
  const { courseSlug, lectureSlug } = useParams();
  const location = useLocation();
  const matches = useMatches();
  const navigate = useNavigate();
  // Another page is on its way: this lesson's address stays as it is until
  // that page is here, or the learner has come back.
  const comingPath = useNavigation().location?.pathname;
  const isBeingLeft =
    comingPath !== undefined && comingPath !== location.pathname;
  const outletContext = useOutletContext<AcademyOutletContext>() ?? {};
  const {
    mobileBottomNavigation = false,
    navigateTo = (dest: any) =>
      navigate(typeof dest === "string" ? dest : dest.path),
    onLearningPlayerMinimizeGestureChange,
    onMiniPlayerRestoreReady,
    openLearningMiniPlayer = () => {},
    openCourseToUnlock,
    persistentPlayerMounted = false,
    registerPersistentPlayer,
  } = outletContext;
  const { data: authUser } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const activeUser = authUser || storeUser;
  // Until the session check answers, the account this tab remembers: the
  // page is drawn for it before its scripts run (its progress from the
  // browser's copy), and the first render must agree with that drawing.
  const rememberedAccount = useRememberedAccount();
  const learnerId = activeUser?.id ?? rememberedAccount?.userId;
  // The page the player was opened from. Minimizing goes back to it.
  const playerReturnPath = useSyncExternalStore(
    subscribeToLearningReturnLocation,
    getLearningReturnLocation,
    getLearningReturnLocationServerSnapshot,
  ).path;
  const {
    data: courseOverview,
    isComplete: isCourseOverviewComplete,
    isLoading: isCourseOverviewLoading,
    isError: isCourseOverviewError,
    isFetching: isCourseOverviewFetching,
  } = useLearningCourse(courseSlug, {
    enabled: Boolean(courseSlug),
  });
  const {
    data: myQuizAssignments,
    isLoading: myQuizAssignmentsLoading,
    isError: isMyQuizAssignmentsError,
    refetch: refetchMyQuizAssignments,
  } = useMyQuizAssignments({
    enabled: Boolean(activeUser),
  });
  const searchParams = useMemo(
    () => new URLSearchParams(location.search),
    [location.search],
  );
  // A lesson chosen by hand ends the look-up at the click: its address comes
  // a moment later, and the list may arrive in between.
  const [chosenLesson, setChosenLesson] = useState<{
    locationKey: string;
    lessonId: number;
    view: CoursePlayerView | undefined;
  } | null>(null);
  const chosenLessonId =
    chosenLesson?.locationKey === location.key ? chosenLesson.lessonId : null;
  // Going back to that address looks its lesson up again.
  useEffect(() => setChosenLesson(null), [location.key]);
  const targetLessonUuid =
    chosenLessonId === null ? searchParams.get("lessonId") : null;
  const threadDeepLinkId = getCoursePlayerThread(location.search);
  const noteDeepLinkId = getCoursePlayerNote(location.search);
  const hasDiscussionDeepLink = Boolean(threadDeepLinkId || noteDeepLinkId);
  const deepLinkLessonUuid =
    (threadDeepLinkId || noteDeepLinkId) && targetLessonUuid
      ? targetLessonUuid
      : null;
  const hasDiscussionReturnPath = isDiscussionsReturnPath(playerReturnPath);

  const canonicalCourseSlug = courseOverview?.course?.slug;
  const hasExplicitLectureSlug = lectureSlug !== undefined;
  const resolvedExplicitLessonId = hasExplicitLectureSlug
    ? resolveLessonIdentifier(lectureSlug)
    : null;
  const routeLessonId = hasExplicitLectureSlug
    ? (resolvedExplicitLessonId ?? 1)
    : courseSlug
      ? getStoredCourseLessonId(courseSlug)
      : 1;

  const allApiLessons = useMemo<CourseLesson[]>(() => {
    if (!courseOverview?.sections) return [];
    const lessons = courseOverview.sections
      .slice()
      .sort((left, right) => left.position - right.position)
      .flatMap((section) =>
        (section.lessons ?? [])
          .slice()
          .sort((left, right) => left.position - right.position),
      );
    // Noted as the lessons are read, before any playback request of the
    // workspace's own hooks (their effects run before this route's).
    if (courseSlug) noteLessonsWithoutVideo(courseSlug, lessons);
    return lessons;
  }, [courseOverview, courseSlug]);

  // Which lessons have no video, for the next visit's head script and the
  // early preload below (neither asks for a reading's playback).
  useEffect(() => {
    if (courseSlug && allApiLessons.length > 0) {
      rememberLessonsWithoutVideo(courseSlug, allApiLessons);
    }
  }, [courseSlug, allApiLessons]);

  // The course's own address opens the lesson this browser had open last, at
  // the number it has now. Read on arrival: the page notes the lesson it
  // shows meanwhile over it.
  const arrivalLessonUuid = useMemo(
    () =>
      courseSlug && !hasExplicitLectureSlug && !targetLessonUuid
        ? getStoredCourseLesson(courseSlug).uuid
        : null,
    [courseSlug, hasExplicitLectureSlug, targetLessonUuid],
  );
  // A list that never comes leaves the lesson to its number.
  const [givenUpLessonUuid, setGivenUpLessonUuid] = useState<string | null>(
    null,
  );
  // A link's lesson is waited for as long: its player is held back meanwhile.
  const namedLessonUuid = targetLessonUuid ?? arrivalLessonUuid;
  useEffect(() => {
    if (!namedLessonUuid) return undefined;
    const timer = window.setTimeout(
      () => setGivenUpLessonUuid(namedLessonUuid),
      STORED_LESSON_WAIT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [namedLessonUuid]);
  const storedLessonUuid =
    chosenLessonId !== null || arrivalLessonUuid === givenUpLessonUuid
      ? null
      : arrivalLessonUuid;
  const wantedLessonUuid = targetLessonUuid ?? storedLessonUuid;
  const resolvedFromUuid = useMemo(() => {
    if (!wantedLessonUuid || allApiLessons.length === 0) return null;
    const idx = allApiLessons.findIndex(
      (l: CourseLesson) => l.id === wantedLessonUuid,
    );
    return idx >= 0 ? idx + 1 : null;
  }, [wantedLessonUuid, allApiLessons]);

  const lessonId = chosenLessonId ?? resolvedFromUuid ?? routeLessonId;

  // The course's own address on a browser that has not opened the course
  // (a new device, a new Chrome profile) has no lesson of its own to go to
  // and opened the first. The server knows the one played last on any
  // device: go there. Decided on arrival, by what this browser held then:
  // the address is rewritten to the first lesson at once (below), and the
  // lesson the server names comes a moment later. The number kept is the
  // lesson this browser fell back to; if the learner has opened another
  // by the time the server answers, they are left where they chose.
  const arrivalLessonRef = useRef(new Map<string, number | false>());
  if (courseSlug && typeof window !== "undefined") {
    const arrivals = arrivalLessonRef.current;
    if (!arrivals.has(courseSlug)) {
      let held = true;
      try {
        held =
          window.localStorage.getItem(
            `veolms-last-lesson-${encodeURIComponent(courseSlug)}`,
          ) !== null;
      } catch {
        // No storage to tell by: leave the lesson as it was.
      }
      arrivals.set(
        courseSlug,
        !hasExplicitLectureSlug && !targetLessonUuid && !held
          ? routeLessonId
          : false,
      );
    }
  }
  const arrivalLesson = courseSlug
    ? (arrivalLessonRef.current.get(courseSlug) ?? false)
    : false;
  const resumeForFreshBrowser = useLearningProgressResumeContext(courseSlug, {
    enabled: arrivalLesson !== false && Boolean(activeUser),
  });
  const resumeLessonNumber =
    resumeForFreshBrowser.data?.resumeLesson?.lessonNumber ?? null;
  useEffect(() => {
    if (!courseSlug || arrivalLesson === false || !resumeLessonNumber) return;
    if (isBeingLeft || isBackJustPressed(location.pathname)) return;
    // Only the first answer decides: later visits go by this browser.
    arrivalLessonRef.current.set(courseSlug, false);
    if (resumeLessonNumber === routeLessonId || routeLessonId !== arrivalLesson)
      return;
    void navigate(
      `${getCoursePlayerPath(courseSlug, resumeLessonNumber)}${location.hash}`,
      { replace: true, state: withKeepScroll(location.state) },
    );
  }, [
    courseSlug,
    arrivalLesson,
    resumeLessonNumber,
    routeLessonId,
    isBeingLeft,
    location.hash,
    location.pathname,
    location.state,
    navigate,
  ]);
  // Any link that names its lesson by id — a discussion deep link or a quiz
  // link from the Quizzes page or a notification — has to wait for the course
  // to load. Canonicalising earlier rewrote the address to the last-watched
  // lesson and dropped the id.
  // A page built for one lesson lists the others only once the course's
  // curriculum is in, so a lesson it does not list yet is still to come.
  const isLessonUuidResolutionPending = Boolean(
    storedLessonUuid
      ? // The list the site was built with can be older than the course: the
        // address keeps no number from it until the server has answered.
        isCourseOverviewFetching
      : targetLessonUuid &&
          ((isCourseOverviewLoading && !courseOverview) ||
            (courseOverview &&
              !isCourseOverviewComplete &&
              !resolvedFromUuid) ||
            // A list kept from before may not have a newer lesson yet: the
            // one being fetched is waited for, as long as the player waits.
            (!resolvedFromUuid &&
              isCourseOverviewFetching &&
              targetLessonUuid !== givenUpLessonUuid)),
  );
  // A quiz link whose lesson the course does not have opens a lesson without
  // the quiz view: it would start a try of that lesson's own quiz. So does one
  // whose list does not come in time; a list that comes later still leads it
  // to its lesson and quiz.
  const quizLessonIsGone = Boolean(
    targetLessonUuid &&
    !resolvedFromUuid &&
    (!isLessonUuidResolutionPending ||
      targetLessonUuid === givenUpLessonUuid) &&
    searchParams.get("view") === "quiz",
  );
  const lessonSearch = useMemo(() => {
    if (!quizLessonIsGone) return location.search;
    const kept = new URLSearchParams(location.search);
    kept.delete("view");
    return `?${kept}`;
  }, [location.search, quizLessonIsGone]);
  // The quiz (`?view=quiz`) or the notes (`?view=notes`) in the video's place.
  // A lesson chosen by hand brings its own: the address still has the link's.
  const requestedLessonView =
    chosenLessonId === null
      ? getCoursePlayerView(lessonSearch)
      : chosenLesson?.view;
  // Until the address has the lesson's number, only this lesson may play.
  const awaitedLessonUuid =
    isLessonUuidResolutionPending || resolvedFromUuid ? storedLessonUuid : null;
  // A link's lesson likewise: its player started on another and changed.
  const linkedLessonUuid =
    (isLessonUuidResolutionPending || resolvedFromUuid) &&
    targetLessonUuid !== givenUpLessonUuid
      ? targetLessonUuid
      : null;
  const isDeepLinkRouteSettled =
    !hasDiscussionDeepLink ||
    Boolean(
      courseOverview &&
      canonicalCourseSlug &&
      canonicalCourseSlug === courseSlug &&
      hasExplicitLectureSlug &&
      resolvedExplicitLessonId !== null &&
      resolvedExplicitLessonId === lessonId &&
      !targetLessonUuid &&
      !isLessonUuidResolutionPending,
    );
  const apiLesson = allApiLessons[lessonId - 1];
  // `meta` above can only name a course the document was built with. Once
  // the course is here the tab is titled with the lesson and the course.
  useDocumentTitle(
    getCourseDocumentTitle(
      "learning",
      { courseSlug, lectureSlug },
      location.pathname,
      matches,
      {
        courseTitle: courseOverview?.course?.title,
        lessonTitle: apiLesson?.title,
      },
    ),
  );
  const quizAssignment = Array.isArray(myQuizAssignments?.assignments)
    ? myQuizAssignments.assignments.find(
        (assignment) =>
          assignment.courseId === courseOverview?.course?.id &&
          assignment.lessonId === apiLesson?.id,
      )
    : undefined;
  // The open lesson's ids, for its card's "Open in VS Code" button.
  const editorCourseId = courseOverview?.course?.id;
  const editorLessonId = apiLesson?.id;
  const editorTarget = useMemo(
    () =>
      editorCourseId && editorLessonId
        ? { courseId: editorCourseId, lessonId: editorLessonId }
        : null,
    [editorCourseId, editorLessonId],
  );

  // `?t=<seconds>`, noted before the address is rewritten without it (below).
  const startInAddress =
    chosenLessonId === null && !isLessonUuidResolutionPending
      ? getCoursePlayerStart(location.search)
      : null;
  useLayoutEffect(() => {
    if (!courseSlug) return;
    const mediaKey = getLessonMediaKey(
      encodeURIComponent(courseSlug),
      lessonId,
    );
    if (startInAddress !== null) askLessonStart(mediaKey, startInAddress);
    else forgetAskedStartOfOtherLessons(mediaKey);
  }, [courseSlug, lessonId, startInAddress]);

  // A link to another lesson than the address's: that one's video is not
  // fetched ahead (unknown until the list is in, when it is not fetched yet).
  const linkLeavesAddressLesson =
    Boolean(targetLessonUuid) && resolvedFromUuid !== routeLessonId;
  useLayoutEffect(() => {
    // The number the address is about to get brings this back.
    if (
      !courseSlug ||
      chosenLessonId !== null ||
      storedLessonUuid ||
      linkLeavesAddressLesson
    )
      return;
    const request = getLearningPlaybackRequestMetadata({
      courseSlug,
      lectureSlug,
    });
    // A reading or a quiz has no playback to start early (the API says 404).
    if (
      request &&
      isRememberedWithoutVideo(request.courseSlug, request.lessonNumber)
    ) {
      return;
    }

    // Hard navigations start from the root head script. This covers SPA lesson
    // changes, where React Router updates the lesson meta tags without a new
    // document and therefore cannot execute that script again.
    void import("../learning/earlyHlsPreload")
      .then(({ startEarlyHlsPreload }) => startEarlyHlsPreload(null, request))
      .catch(() => undefined);
  }, [
    chosenLessonId,
    courseSlug,
    lectureSlug,
    linkLeavesAddressLesson,
    storedLessonUuid,
  ]);

  useEffect(() => {
    if (isLessonUuidResolutionPending) return;
    if (chosenLessonId !== null) return;
    if (
      hasDiscussionDeepLink &&
      (!courseOverview ||
        (canonicalCourseSlug && canonicalCourseSlug !== courseSlug))
    )
      return;

    // The login pop-up's parameters are not part of the lesson's address:
    // they are left out of the comparison and carried over a rewrite.
    const currentPath = `${location.pathname}${stripLoginDialogParams(location.search)}`;
    const nextPath = courseSlug
      ? upsertCoursePlayerSessionFromRoute(courseSlug, lessonSearch, lessonId)
      : playerReturnPath;
    if (
      currentPath !== nextPath &&
      !isBeingLeft &&
      !isBackJustPressed(location.pathname)
    ) {
      // A heading of the notes (`#<heading id>`) stays in the address.
      void navigate(
        `${keepLoginDialogOpen(location.search, nextPath)}${location.hash}`,
        { replace: true, state: withKeepScroll(location.state) },
      );
    }
  }, [
    chosenLessonId,
    courseSlug,
    canonicalCourseSlug,
    courseOverview,
    hasDiscussionDeepLink,
    isBeingLeft,
    isLessonUuidResolutionPending,
    lessonId,
    lessonSearch,
    location.hash,
    location.pathname,
    location.search,
    navigate,
    playerReturnPath,
  ]);

  // Older saved sessions and shared links may still contain a course UUID.
  // Resolve it once and keep the public learning URL slug-based.
  useEffect(() => {
    if (
      !courseSlug ||
      !canonicalCourseSlug ||
      canonicalCourseSlug === courseSlug
    )
      return;
    // The lesson being looked up is not in the address this one replaces.
    if (isLessonUuidResolutionPending) return;
    if (chosenLessonId !== null) return;

    migrateCoursePlayerSessionKey(courseSlug, canonicalCourseSlug);
    if (isBeingLeft || isBackJustPressed(location.pathname)) return;
    const threadId = noteDeepLinkId ? null : threadDeepLinkId;
    const nextPath = getCoursePlayerPath(canonicalCourseSlug, lessonId, {
      threadId,
      ...getCoursePlayerThreadLink(location.search),
      noteId: noteDeepLinkId,
      view: requestedLessonView,
    });
    // A heading of the notes (`#<heading id>`) stays in the address.
    void navigate(
      `${keepLoginDialogOpen(location.search, nextPath)}${location.hash}`,
      { replace: true, state: withKeepScroll(location.state) },
    );
  }, [
    canonicalCourseSlug,
    chosenLessonId,
    courseSlug,
    hasDiscussionDeepLink,
    requestedLessonView,
    isBeingLeft,
    isLessonUuidResolutionPending,
    lessonId,
    location.hash,
    location.pathname,
    location.search,
    navigate,
    noteDeepLinkId,
    threadDeepLinkId,
  ]);

  const selectLesson = useCallback(
    (nextLessonId: number, view?: CoursePlayerView) => {
      if (!courseSlug) return;
      if (namedLessonUuid) {
        setChosenLesson({
          locationKey: location.key,
          lessonId: nextLessonId,
          view,
        });
      }
      const isSameLesson = nextLessonId === lessonId;
      const noteId = isSameLesson ? getCoursePlayerNote(location.search) : null;
      const threadId =
        isSameLesson && !noteId ? getCoursePlayerThread(location.search) : null;
      const path = getCoursePlayerPath(courseSlug, nextLessonId, {
        threadId,
        ...getCoursePlayerThreadLink(location.search),
        noteId,
        view,
      });
      navigateTo(path, { exact: true });
    },
    [
      courseSlug,
      lessonId,
      location.key,
      location.search,
      namedLessonUuid,
      navigateTo,
    ],
  );
  const openCourseOverview = useCallback(() => {
    if (!courseSlug) return;
    if (hasDiscussionReturnPath) {
      navigateTo(playerReturnPath, { exact: true, replace: true });
      return;
    }
    navigateTo(`/courses/${encodeURIComponent(courseSlug)}/overview`);
  }, [courseSlug, hasDiscussionReturnPath, navigateTo, playerReturnPath]);
  // A locked lesson's "Unlock the course": the course page with the player
  // closed rather than minimized (see `openCourseToUnlock`).
  const unlockCourse = useCallback(() => {
    if (!courseSlug) return;
    if (openCourseToUnlock) {
      openCourseToUnlock(courseSlug);
      return;
    }
    navigateTo(`/courses/${encodeURIComponent(courseSlug)}/overview`);
  }, [courseSlug, navigateTo, openCourseToUnlock]);
  const openLogin = useCallback(() => {
    navigateTo(
      buildLoginPath(
        `${location.pathname}${stripLoginDialogParams(location.search)}`,
        "discussion",
      ),
      {
        exact: true,
      },
    );
  }, [location.pathname, location.search, navigateTo]);
  const minimizePlayer = useCallback(
    (request: LearningMiniPlayerRequest) => {
      openLearningMiniPlayer({
        ...request,
        lessonPath: `${location.pathname}${location.search}`,
        returnPath: playerReturnPath,
      });
    },
    [
      location.pathname,
      location.search,
      openLearningMiniPlayer,
      playerReturnPath,
    ],
  );

  const online = useOnlineStatus();
  if (!online && isCourseOverviewError && !courseOverview) {
    // One message: without the course there is no list, no player, no text.
    return (
      <div className="grid min-h-dvh content-start p-3">
        <OfflineLine />
        <NeedsInternet />
      </div>
    );
  }

  // No Suspense boundary here: nothing in the workspace suspends (its lazy
  // parts have their own), and a boundary is hydrated in a pass of its own
  // after the rest of the page. The effects of that first pass had already
  // put this tab's copies of the learner's answers in place (their access,
  // see services/accountSessionCopies.ts), so the workspace then rendered
  // locks the built page did not have, and React threw the whole lesson
  // page away and drew it again: the list back at its top, the bar loose.
  return (
    <>
      {/* The video player's host is mounted by the academy layout the
          moment this page registers its player, from a module loaded on
          demand. The document preloads that module (and waits for it
          before hydrating, see routing/prerenderedBodies.tsx), so the
          player renders in the same commit as the registration instead of
          suspending on its code and sitting out React's fallback throttle
          as an empty black box. Its stylesheets are not linked here: this
          route links them itself, and one more copy of the player's made
          Chrome restyle the whole page for every stylesheet added later. */}
      <link
        rel="modulepreload"
        href={LEARNING_PLAYER_HOST_CHUNK_URL_PLACEHOLDER}
      />
      {LEARNING_PLAYER_HOST_JS_URLS.map((href) => (
        <link key={href} rel="modulepreload" href={href} />
      ))}
      <LessonEditorTargetContext.Provider value={editorTarget}>
        <LearningWorkspace
          key={courseSlug}
          courseSlug={courseSlug}
          userId={learnerId}
          lessonId={lessonId}
          awaitedLessonUuid={awaitedLessonUuid}
          linkedLessonUuid={linkedLessonUuid}
          targetLessonUuid={targetLessonUuid}
          initialLessonView={requestedLessonView ?? "video"}
          mobileBottomNavigation={mobileBottomNavigation}
          onSelectLesson={selectLesson}
          onOpenCourseOverview={openCourseOverview}
          onOpenEditor={navigateTo}
          onUnlockCourse={unlockCourse}
          onOpenLogin={openLogin}
          onMinimizeGestureChange={onLearningPlayerMinimizeGestureChange}
          onMiniPlayerRestoreReady={onMiniPlayerRestoreReady}
          persistentPlayerCourseRouteKey={courseSlug}
          persistentPlayerLessonPath={`${location.pathname}${location.search}`}
          persistentPlayerReturnPath={playerReturnPath}
          courseNavigationActionLabel={
            hasDiscussionReturnPath ? "Back to Discussions" : undefined
          }
          persistentPlayerMounted={persistentPlayerMounted}
          registerPersistentPlayer={registerPersistentPlayer}
          onMinimizePlayer={minimizePlayer}
          deepLinkLessonUuid={deepLinkLessonUuid}
          isDiscussionDeepLink={hasDiscussionDeepLink}
          deepLinkRouteSettled={isDeepLinkRouteSettled}
          noteDeepLinkId={noteDeepLinkId}
          quizAssignment={quizAssignment ?? null}
          quizAssignments={myQuizAssignments?.assignments ?? null}
          quizAssignmentLoading={myQuizAssignmentsLoading}
          quizAssignmentsFailed={isMyQuizAssignmentsError && !myQuizAssignments}
          onRetryQuizAssignments={() => void refetchMyQuizAssignments()}
        />
      </LessonEditorTargetContext.Provider>
    </>
  );
}
