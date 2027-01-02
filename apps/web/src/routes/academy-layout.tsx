import {
  lazy,
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Outlet,
  useLocation,
  useMatches,
  useNavigate,
  useParams,
} from "react-router";
import type { Route } from "./+types/academy-layout";
import academyShellStylesheet from "../shell-theme.css?url";
import type { AcademyStaticPageData } from "./academyStaticPageData";
import { CoursesPage } from "../CoursesPage";
import {
  getCourseRouteKey,
  type Course,
  type CourseOpenOptions,
} from "../courses/catalogue";
import { getStudentCatalogueEnrollmentFilterFromPath } from "../courses/catalogueRoutes";
import {
  authKeys,
  onSignedOutHere,
  useCurrentUser,
  useSignOut,
} from "../services/auth";
import { useAuthStore } from "../store/auth.store";
import { notePage } from "../lib/pageBeforeChat";
import { queryClient } from "../lib/query-client";
import { takeWaitingBuild } from "../lib/chunk-reload";
import type { LearningCourse } from "../StudentPages";
import {
  getLearningReturnLocation,
  getLearningReturnLocationServerSnapshot,
  rememberLearningReturnLocation,
  subscribeToLearningReturnLocation,
} from "../learning/learningReturnLocation";
import type {
  LearningPlayerPresentation,
  PersistentLearningPlayerRegistration,
  RegisterPersistentLearningPlayer,
} from "../learning/player/PersistentLearningPlayerHost";
import type { LessonPlayerMinimizeGestureState } from "../learning/player/useLessonPlayerMinimizeGesture";
import { resetLessonPlayerHeight } from "../learning/player/LessonPlayerHeightHandle";
import { getCoursePlayerPath } from "../learning/coursePlayerNavigation";
import { isOffline } from "../lib/connection";
import { requestLessonAutoplay } from "../learning/lessonAutoplayRequest";
import {
  easeLearningPlayerMotionProgress,
  getLearningBackgroundMotionState,
  isDesktopLearningMinimizeViewport,
  LEARNING_BACKGROUND_REVEAL_END_VIEWPORT_PROGRESS,
  LEARNING_PLAYER_MOTION_DURATION_MS,
} from "../learning/player/learningPlayerMotion";
import {
  shouldDemoteDetachedPersistentPlayer,
  shouldRestoreMiniPlayerForMatchingCourse,
} from "../learning/player/persistentPlayerRegistration";
import {
  applyPersistentMiniPlayerLessonChange,
  courseRouteKeyFromLessonPath,
  resolveLearningMiniPlayerLessonPath,
  resolveMiniPlayerCourseId,
} from "../learning/player/persistentMiniPlayerLesson";
import { onPlaybackAccessRefused } from "../learning/playbackAccessRefused";
import {
  getCachedVideoPlaybackBootstrap,
  getPlaybackAnswersGeneration,
  getVideoPlaybackBootstrap,
  refreshVideoPlaybackToken,
  VideoPlaybackBootstrapError,
} from "../learning/videoPlaybackBootstrap";

const loadPersistentLearningPlayerHost =
  persistentLearningPlayerHostBody.preload;
const PersistentLearningPlayerHost = persistentLearningPlayerHostBody.Body;
const loadLearningMiniPlayer = () =>
  import("../learning/player/LearningMiniPlayer");
const LearningMiniPlayer = lazy(() =>
  loadLearningMiniPlayer().then((module) => ({
    default: module.LearningMiniPlayer,
  })),
);
import { clearLearningMiniPlayerSession } from "../learning/player/learningMiniPlayerPersistence";
import type { LearningMiniPlayerSession } from "../learning/player/learningMiniPlayerTypes";
import {
  closeLearningMiniPlayerSession,
  getLearningMiniPlayerServerSnapshot,
  getLearningMiniPlayerSnapshot,
  openLearningMiniPlayerSession,
  subscribeToLearningMiniPlayer,
  syncStoredLearningMiniPlayerLesson,
} from "../learning/player/learningMiniPlayerStore";
import type { NavigateTo, NavigationOptions } from "../routing/navigation";
import { AcademyRouteGuard } from "../routing/RouteGuards";
import { persistentLearningPlayerHostBody } from "../routing/prerenderedBodies";
import { useCapabilities } from "../services/authorization/authorization.queries";
import { ProfileNavigationProvider } from "../profiles/ProfileLink";
import { ProfilePreviewHost } from "../profiles/ProfilePreviewHost";
import {
  buildLoginDialogPath,
  buildLoginPath,
  differOnlyByLoginDialog,
  isPublicProfilePath,
  LOGIN_PATH,
  readLoginPurpose,
} from "../routing/routeAccess";
import { LoginDialogHost } from "../auth/LoginDialogHost";
import { isModalOpen } from "../components/layers/useModalLayer";
import { ShortcutsHost } from "../shortcuts/ShortcutsHost";
import {
  getNavigationDestination,
  getRoleNavigationItems,
  type NavigationItemWithMetadata,
} from "../shell/navigation";
import {
  getUserRoles,
  getWorkspaceRoleStorageKey,
  hasAdminRole,
  isStaffRole,
  resolveWorkspaceRole,
} from "../shell/workspaceRole";
import {
  asksToKeepScroll,
  followApplicationScrollPosition,
  forgetKeepScrollRequest,
  readApplicationScrollPosition,
  scrollApplicationTo,
  type ApplicationScrollPosition,
} from "../shell/applicationScroll";
import { ITEM_STEP_KEY } from "../navigation/useBackDismiss";
import { getInitialSidebarPreferences } from "../shell/sidebarPreferences";
import { normalizeSidebarDockItems } from "../settings/settingsPreferences";
// Not the autosync barrel: that would pull the autosave UI and TanStack
// persistence helpers into the shell bundle.
import { autosyncManager } from "../lib/autosync/manager";
import {
  getNumberShortcutIndex,
  sidebarNumberKeysNeedAlt,
  isEditingShortcutTarget,
} from "../keyboardShortcuts";
import { wasTypingJustNow } from "../typingQuietTime";
import {
  getNavigationMatch,
  resolveActiveRouteSection,
} from "../routing/activeRouteSection";
import { useHydrated } from "../courses/viewerCourseState";
import {
  currentHistoryIndex,
  EDITOR_RETURN_INDEX_KEY,
  EDITOR_RETURN_STATE_KEY,
  nextEditorReturn,
} from "../courses/editorReturn";
import { openMenuSection } from "../routing/sectionReturn";
import { rememberNavigationOrigin } from "../routing/navigationOriginEarlyState";
import { NO_VIDEO_NOTICE } from "../learning/lessonWithoutVideo";
import {
  mayPlayOnceOnline,
  videoPlaybackFailureNotice,
  toVideoPlaybackBootstrapError,
} from "../learning/videoPlaybackFailure";
import {
  cannotStreamLesson,
  noMediaSourceNotice,
} from "../learning/player/mediaSourceSupport";
import {
  beginLessonOpening,
  endLessonOpening,
} from "../learning/lessonOpeningState";
import { LessonOpeningOverlay } from "../learning/LessonOpeningOverlay";
import { TabHistoryProvider } from "../editing/history";
import "../downloads/registerDownloadsPages";
import {
  getDestinationPath,
  getMatchedRouteDescriptor,
  getStaticRouteDescriptor,
  normalizeNavigationPath,
} from "../routing/routeDescriptors";
import { resolveLearningBackgroundSurface } from "../learning/learningPagePreview";
import { useCourseOverviewDocumentTitle } from "../routing/useCourseDocumentTitle";
import { showLoginDialogAhead } from "../store/loginDialogIntent";

export const links: Route.LinksFunction = () => [
  { rel: "stylesheet", href: academyShellStylesheet },
];

export interface AcademyOutletContext {
  mobileBottomNavigation: boolean;
  navigateTo: NavigateTo;
  onLearningPlayerMinimizeGestureChange: (
    state: LessonPlayerMinimizeGestureState,
  ) => void;
  onMiniPlayerRestoreReady: () => void;
  openLearningMiniPlayer: (session: LearningMiniPlayerSession) => void;
  /** See `openCourseToUnlock`. */
  openCourseToUnlock: (courseSlug: string) => void;
  persistentPlayerMounted: boolean;
  registerPersistentPlayer: RegisterPersistentLearningPlayer;
}

interface ApplicationScrollRestorationEntry {
  position: ApplicationScrollPosition;
  canRestoreScroll?: NavigationOptions["canRestoreScroll"];
}

const getApplicationScrollStorageKey = (
  path: string,
  restorationKey?: string,
) => (restorationKey ? `${path}\u0000${restorationKey}` : path);

const ACADEMY_NAVIGATION_ORIGIN_PATH = "academyNavigationOriginPath";
const ACADEMY_NAVIGATION_ORIGIN_SECTION = "academyNavigationOriginSection";
/**
 * The lesson a course's page or a member's profile was opened from (the
 * course picture in the lesson page's content panel, or a name or picture in
 * its discussion, leads there). The origin above is a menu page and is
 * carried through the lesson unchanged, so "back" on the course's page used
 * to skip the lesson and return to that menu page; with this the page goes
 * back to the lesson it came from, and says so.
 */
const ACADEMY_NAVIGATION_LESSON_RETURN_PATH =
  "academyNavigationLessonReturnPath";
/** What the back link is called when it returns to a lesson. */
const LESSON_RETURN_LABEL = "Learning page";

function readAcademyNavigationState(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function getWorkspaceNavigationItems(
  user: { id?: string } | null | undefined,
  settingsDocked: boolean,
  /** The user's permissions, null while they load (see navigation.ts). */
  permissions: readonly string[] | null,
) {
  const roles = getUserRoles(user);
  let storedRole: string | null = null;
  if (typeof window !== "undefined") {
    try {
      storedRole = localStorage.getItem(getWorkspaceRoleStorageKey(user?.id));
    } catch {
      storedRole = null;
    }
  }
  const rolePreference =
    storedRole === "creator" || storedRole === "student"
      ? storedRole
      : isStaffRole(roles)
        ? "creator"
        : "student";
  const navigation = getRoleNavigationItems(
    resolveWorkspaceRole(roles, rolePreference),
    hasAdminRole(roles),
    { roles: roles ?? [], permissions },
  );
  return navigation.filter(
    ([label]) => label !== "Settings" || !settingsDocked,
  );
}

function getFallbackNavigationPath(
  path: string,
  items: readonly NavigationItemWithMetadata[],
) {
  const match = getNavigationMatch(path, items);
  if (match && !match.exact) return match.path;
  const courses = items.find(([label]) => label === "Courses");
  if (courses?.[2]?.routeLink) return courses[2].routeLink;
  return items[0]?.[2]?.routeLink ?? "/";
}

/**
 * The application frame is one element, and the moment a minimize begins it
 * takes the shape of the page that is coming (one wide frame) in place of the
 * lesson's (a frame for the lesson and one for the course content). So that
 * the new frame does not simply appear, its surface is faded in step with the
 * page shown behind the video: told here how far that page has been
 * revealed, and over how long to get there (see learning-split-layout.css).
 * When the page settles in for good (a timed reveal to the whole of it) the
 * frame also takes back its drop shadow, faded in over the same time, so that
 * it is already there when the page takes over from the stand-in.
 */
const setLearningFrameReveal = (
  stage: HTMLElement,
  reveal: string,
  duration: string,
) => {
  const frame = stage.closest<HTMLElement>(".courses-main-frame");
  if (!frame) return;
  frame.dataset.learningFrameReveal = "";
  frame.style.setProperty("--learning-frame-reveal", reveal);
  frame.style.setProperty("--learning-frame-reveal-duration", duration);
  frame.toggleAttribute(
    "data-learning-frame-revealed",
    reveal === "1" && duration !== "0ms",
  );
};

const clearLearningPlayerMotionProperties = (element: HTMLElement) => {
  const frame = element.closest<HTMLElement>(".courses-main-frame");
  if (frame) {
    delete frame.dataset.learningFrameReveal;
    delete frame.dataset.learningFrameRevealed;
    frame.style.removeProperty("--learning-frame-reveal");
    frame.style.removeProperty("--learning-frame-reveal-duration");
  }
  element.style.removeProperty("--learning-background-reveal");
  element.style.removeProperty("--learning-background-reveal-duration");
  element.style.removeProperty("--learning-player-content-motion-duration");
  element.style.removeProperty("--learning-player-content-opacity");
  element.style.removeProperty("--learning-player-content-offset-y");
  delete element.dataset.learningPlayerMotion;
  delete element.dataset.learningPlayerRestoring;
};

const isSettingsPath = (path: string) => {
  const pathname = normalizeNavigationPath(path.split(/[?#]/, 1)[0] || "/");
  return pathname === "/settings" || pathname.startsWith("/settings/");
};

const isLearningRoutePath = (path: string) =>
  normalizeNavigationPath(path.split(/[?#]/, 1)[0] || "/").startsWith(
    "/learn/",
  );

/** A page the player can go back to: not a lesson, and not the sign-out step. */
const isLearningReturnCandidate = (path: string) =>
  !isLearningRoutePath(path) &&
  normalizeNavigationPath(path.split(/[?#]/, 1)[0] || "/") !== "/logout";

/**
 * A lesson opened from settings still counts as being inside settings: when
 * the player is minimized back, leaving settings must go to wherever settings
 * was opened from, not back into the lesson.
 */
const isLessonOpenedFromSettings = (path: string) =>
  isLearningRoutePath(path) && isSettingsPath(getLearningReturnLocation().path);

/** The course a course-overview address is for; null for any other address. */
const getCourseOverviewRouteKey = (path: string) => {
  const pathname = normalizeNavigationPath(path.split(/[?#]/, 1)[0] || "/");
  const parts = pathname.split("/").filter(Boolean);
  if (
    parts.length !== 3 ||
    parts[0] !== "courses" ||
    !parts[1] ||
    parts[2] !== "overview"
  ) {
    return null;
  }
  return parts[1];
};

const getLearningCourseRouteKey = (path: string) => {
  const pathname = normalizeNavigationPath(path.split(/[?#]/, 1)[0] || "/");
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "learn" || !parts[1]) return null;
  try {
    return decodeURIComponent(parts[1]);
  } catch {
    return parts[1];
  }
};

/** The page behind a swiped-down video starts to show at this progress. */
const SWIPE_BACKGROUND_REVEAL_START_PROGRESS = 0.1;
/** ...and is fully showing by this one. */
const SWIPE_BACKGROUND_REVEAL_END_PROGRESS = 0.45;

/** The router's own key of the browser's entry, as `location.key` has it. */
const historyLocationKey = () =>
  (window.history.state as { key?: string } | null)?.key ?? "default";

export default function AcademyLayout() {
  const matches = useMatches();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    courseSlug,
    quizId,
    assignmentId,
    username,
    couponId,
    workshopId,
    workshopSlug,
  } = useParams();
  const applicationScrollPositionsRef = useRef(
    new Map<string, ApplicationScrollRestorationEntry>(),
  );
  const pendingScrollPositionRef = useRef<{
    destinationPath: string;
    sourcePath: string;
    position: ApplicationScrollPosition;
    canRestoreScroll?: NavigationOptions["canRestoreScroll"];
  } | null>(null);
  const locationPathRef = useRef(
    `${location.pathname}${location.search}${location.hash}`,
  );
  // The history entry being left since `locationPathRef` was set ahead.
  const leavingLocationKeyRef = useRef<string | null>(null);
  const renderedLocationPathRef = useRef(locationPathRef.current);
  const returnHistoryEntryRef = useRef<{ path: string; index: number } | null>(
    null,
  );
  const settingsReturnLocationRef = useRef({
    path: "/",
    left: 0,
    top: 0,
  });
  const numberNavigationTimerRef = useRef<number | null>(null);
  const learningMiniPlayer = useSyncExternalStore(
    subscribeToLearningMiniPlayer,
    getLearningMiniPlayerSnapshot,
    getLearningMiniPlayerServerSnapshot,
  );
  const learningReturnLocation = useSyncExternalStore(
    subscribeToLearningReturnLocation,
    getLearningReturnLocation,
    getLearningReturnLocationServerSnapshot,
  );
  const [learningBackgroundMounted, setLearningBackgroundMounted] =
    useState(false);
  const [persistentPlayer, setPersistentPlayer] =
    useState<PersistentLearningPlayerRegistration | null>(null);
  const [playerPresentation, setPlayerPresentation] =
    useState<LearningPlayerPresentation>("full");
  const persistentPlayerRef =
    useRef<PersistentLearningPlayerRegistration | null>(null);
  const selectPersistentMiniPlayerLessonRef = useRef<
    (lessonNumber: number, options?: { retry?: boolean }) => void
  >(() => {});
  const playerPresentationRef = useRef<LearningPlayerPresentation>("full");
  const persistentRegistrationTokenRef = useRef<symbol | null>(null);
  // Set when the lesson page is left to unlock its course: the player it
  // leaves behind is closed then, not minimized. See `openCourseToUnlock`.
  const closePlayerOnLeaveRef = useRef(false);
  // The lesson whose small player was closed while its page was still up.
  const closedLessonPathRef = useRef<string | null>(null);
  const playerRestoreVersionRef = useRef(0);
  const learningBackgroundMountedRef = useRef(false);
  const learningMotionStageRef = useRef<HTMLDivElement>(null);
  const learningMotionFadeStartViewportProgressRef = useRef<number | null>(
    null,
  );
  const learningMotionOffsetYRef = useRef(0);
  const learningMotionViewportHeightRef = useRef(0);
  const surfaceMotionFrameRef = useRef<number | null>(null);
  const surfaceMotionTimerRef = useRef<number | null>(null);
  const surfaceMotionVersionRef = useRef(0);
  const restoringPlayerRef = useRef(false);
  const restoreLearningMiniPlayerRef = useRef<() => void>(() => {});
  const commitPersistentPlayerRestoreRef = useRef<() => void>(() => {});
  const selectLessonTokenRef = useRef(0);
  const currentLocationPath = `${location.pathname}${location.search}${location.hash}`;
  const route = getMatchedRouteDescriptor(matches, location.pathname);
  useCourseOverviewDocumentTitle(route.kind === "course-overview");
  const staticCourseRouteData = matches.find((match) => match.id === "root")
    ?.loaderData as AcademyStaticPageData | undefined;
  const {
    data: authUser,
    isError: authUserError,
    isFetched: authUserFetched,
  } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const activeUser = authUserFetched && !authUserError ? authUser : storeUser;
  // The menu a team member has is cut to their permissions; the shortcuts
  // and fallbacks below read the same menu.
  const navigationPermissions =
    useCapabilities({ enabled: Boolean(activeUser) }).data?.permissions ?? null;
  const navigationPermissionsRef = useRef(navigationPermissions);
  useEffect(() => {
    navigationPermissionsRef.current = navigationPermissions;
  }, [navigationPermissions]);
  const settingsDocked = normalizeSidebarDockItems(
    getInitialSidebarPreferences().dockItems,
  ).includes("settings");
  // The menu depends on the workspace role ("view as"), which is kept in
  // local storage and can be switched without the user object changing. It is
  // therefore re-read on every navigation; held for the whole session, a role
  // switch left this list on the old role's menu, so the new role's extra
  // pages were not recognised as menu pages and never showed as selected.
  const workspaceNavigationItems = useMemo(
    () =>
      getWorkspaceNavigationItems(
        activeUser,
        settingsDocked,
        navigationPermissions,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- location.key is the re-read trigger
    [activeUser, settingsDocked, navigationPermissions, location.key],
  );
  const currentNavigationState = readAcademyNavigationState(location.state);
  const originPathValue =
    currentNavigationState[ACADEMY_NAVIGATION_ORIGIN_PATH];
  const originSectionValue =
    currentNavigationState[ACADEMY_NAVIGATION_ORIGIN_SECTION];
  // The page is built without knowing where the reader came from; what the
  // origin changes (the highlighted menu item, the back link's words) is
  // applied in the render after hydration, an update React does apply. In
  // the hydrating render itself it would differ from the built page, and
  // React keeps a built attribute it disagrees with: the menu item stayed
  // on Courses after a reload of a course page opened from Home. Before
  // the first paint the document's head shows the origin already (see
  // `routing/navigationOriginEarlyState.ts`).
  const hydrated = useHydrated();
  const hasValidNavigationOrigin =
    hydrated &&
    typeof originPathValue === "string" &&
    originPathValue.startsWith("/") &&
    !originPathValue.startsWith("//") &&
    typeof originSectionValue === "string" &&
    workspaceNavigationItems.some(([label]) => label === originSectionValue);
  const lessonReturnPathValue =
    currentNavigationState[ACADEMY_NAVIGATION_LESSON_RETURN_PATH];
  // Only a profile returns to a lesson, and only to a lesson address. A
  // course's page goes back to the menu section the reader is in (Courses,
  // Home), not to the lesson it was opened from.
  const lessonReturnPath =
    route.kind === "shell" &&
    route.page === "public-profile" &&
    typeof lessonReturnPathValue === "string" &&
    isLearningRoutePath(lessonReturnPathValue)
      ? lessonReturnPathValue
      : null;
  const currentNavigationMatch = getNavigationMatch(
    location.pathname,
    workspaceNavigationItems,
  );
  // "Not found" is no sidebar entry, but it is the section the page has to
  // be told about, and it comes before everything else that could name a
  // section (see `resolveActiveRouteSection`).
  const activeRouteSection = resolveActiveRouteSection({
    routeSection: route.section,
    originSection: hasValidNavigationOrigin ? originSectionValue : undefined,
    navigationMatch: currentNavigationMatch,
    navigationItems: workspaceNavigationItems,
    menuKnown: authUserFetched || Boolean(storeUser),
    ownEntryOnly: route.kind === "shell" && route.fromPlugin,
  });
  const showRouteBackButton = !currentNavigationMatch?.exact;
  // Kept for a reload of this page in this tab: the hosted site's redirect
  // to the address with a trailing slash drops the history state.
  useEffect(() => {
    if (!hasValidNavigationOrigin) return;
    rememberNavigationOrigin(location.pathname, {
      section: originSectionValue as string,
      path: originPathValue as string,
    });
  }, [
    hasValidNavigationOrigin,
    location.pathname,
    originPathValue,
    originSectionValue,
  ]);

  useLayoutEffect(() => {
    // The page being left can still draw a change made just before (a filter).
    // Taken as the address, it made the next press on its menu entry look
    // like "already there", and the press did nothing.
    if (location.key !== leavingLocationKeyRef.current) {
      leavingLocationKeyRef.current = null;
      locationPathRef.current = currentLocationPath;
    }
    if (!isLearningRoutePath(currentLocationPath)) {
      closedLessonPathRef.current = null;
    }
    if (
      !isSettingsPath(currentLocationPath) &&
      !isLessonOpenedFromSettings(currentLocationPath)
    ) {
      settingsReturnLocationRef.current.path = currentLocationPath;
    }
  }, [currentLocationPath, location.key]);

  // Every page that is not a lesson is where the player would go back to, so
  // it is recorded on arrival together with its highlighted section. Its
  // scroll position is added when the learner leaves it.
  useLayoutEffect(() => {
    if (!isLearningReturnCandidate(currentLocationPath)) return;
    rememberLearningReturnLocation({
      path: currentLocationPath,
      section: activeRouteSection ?? null,
    });
    // Where that page sits in the browser's history, so that minimizing the
    // player can step back to it instead of pushing it a second time.
    const historyIndex = (window.history.state as { idx?: unknown } | null)
      ?.idx;
    returnHistoryEntryRef.current =
      typeof historyIndex === "number"
        ? { path: currentLocationPath, index: historyIndex }
        : null;
  }, [activeRouteSection, currentLocationPath]);

  useEffect(() => {
    // A plain link reloads the document, so nothing else sees the page go.
    const rememberScrollPosition = () => {
      const path = renderedLocationPathRef.current;
      if (!isLearningReturnCandidate(path)) return;
      rememberLearningReturnLocation({
        path,
        ...readApplicationScrollPosition(),
      });
    };
    window.addEventListener("pagehide", rememberScrollPosition);
    return () => window.removeEventListener("pagehide", rememberScrollPosition);
  }, []);

  const { signOut } = useSignOut();

  useLayoutEffect(() => {
    const pathname = normalizeNavigationPath(location.pathname);
    if (pathname !== "/home") return;
    void navigate(`/${location.search}${location.hash}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);

  useLayoutEffect(() => {
    if (normalizeNavigationPath(location.pathname) !== "/wishlist") return;
    void navigate(`/courses/wishlist${location.search}${location.hash}`, {
      replace: true,
    });
  }, [location.hash, location.pathname, location.search, navigate]);

  useEffect(() => {
    const pathname = normalizeNavigationPath(location.pathname);
    if (pathname === "/logout") {
      void signOut().then((result) => {
        // Signed out: the home page, as a visitor. Still signed in (the
        // server did not end the session): back to where they came from.
        if (result === "signed-out") void navigate("/", { replace: true });
        else void navigate(-1);
      });
      return;
    }
    const destination = pathname === "/my-learning" ? "/courses" : null;
    if (destination)
      void navigate(`${destination}${location.search}`, { replace: true });
  }, [location.pathname, location.search, navigate, signOut]);

  useEffect(() => notePage(location.pathname), [location.pathname]);

  useLayoutEffect(() => {
    const previousPath = renderedLocationPathRef.current;
    const pending = pendingScrollPositionRef.current;
    if (previousPath === currentLocationPath && !pending) return;
    // The page only tidied its own address, or the login pop-up came up over
    // it or went away (however it was opened or closed, Back included): the
    // reader stays where they are.
    if (
      previousPath !== currentLocationPath &&
      !pending &&
      (asksToKeepScroll(location.state) ||
        differOnlyByLoginDialog(previousPath, currentLocationPath))
    ) {
      renderedLocationPathRef.current = currentLocationPath;
      return;
    }

    if (previousPath !== currentLocationPath) {
      if (pending?.sourcePath !== previousPath) {
        const previousPosition = readApplicationScrollPosition();
        applicationScrollPositionsRef.current.set(previousPath, {
          position: previousPosition,
        });
        // A lesson reached by a plain route change or the browser history
        // never passes through navigateTo, which is what records this.
        if (
          isLearningRoutePath(currentLocationPath) &&
          isLearningReturnCandidate(previousPath)
        ) {
          rememberLearningReturnLocation({
            path: previousPath,
            ...previousPosition,
          });
        }
      }
      renderedLocationPathRef.current = currentLocationPath;
    }

    const storedEntry =
      applicationScrollPositionsRef.current.get(currentLocationPath);
    const position =
      pending?.destinationPath === currentLocationPath
        ? pending.position
        : (storedEntry?.position ?? { left: 0, top: 0 });
    const canRestoreScroll =
      pending?.destinationPath === currentLocationPath
        ? pending.canRestoreScroll
        : storedEntry?.canRestoreScroll;
    pendingScrollPositionRef.current = null;
    const restorePosition = () => {
      const shouldRestore = canRestoreScroll?.(position) ?? true;
      scrollApplicationTo({
        ...(shouldRestore ? position : { left: 0, top: 0 }),
        behavior: "auto",
      });
    };
    restorePosition();
    const frame = window.requestAnimationFrame(restorePosition);
    // After a reload the page is still loading its code and data, so it may
    // not be tall enough for the position yet.
    const stopFollowingPosition =
      (canRestoreScroll?.(position) ?? true)
        ? followApplicationScrollPosition(position)
        : undefined;
    return () => {
      window.cancelAnimationFrame(frame);
      stopFollowingPosition?.();
    };
  }, [currentLocationPath]);

  // A request to keep the scroll position is for that one address change:
  // coming back to the entry through the browser history restores its
  // position as usual. Runs after the effect above has read it.
  useLayoutEffect(() => {
    if (asksToKeepScroll(location.state)) forgetKeepScrollRequest();
  }, [location.key, location.state]);

  useEffect(() => {
    const previousScrollRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = previousScrollRestoration;
    };
  }, []);

  // The address a route change was asked for is recorded before it arrives,
  // so a second request made meanwhile compares against it. A change can be
  // cancelled on the way (a Back or another navigation took over); the page
  // then stays where it was, and the recorded address must follow it, or
  // every later request for the same page would look like "already there"
  // and do nothing.
  // Whichever page the app lands on next takes over from a lesson's loading
  // state (see LessonOpeningOverlay): the lesson page, or wherever it went
  // instead (a sign-in, a course it cannot open). In the same commit, so
  // nothing shows in between.
  useLayoutEffect(() => {
    endLessonOpening();
  }, [location.key]);

  const followNavigation = useCallback(
    (path: string, navigation: void | Promise<void>) => {
      void Promise.resolve(navigation).then(() => {
        // A lesson asked for and then cancelled on the way leaves this page
        // up: it must not stay covered by the lesson's loading state.
        if (!isLearningRoutePath(window.location.pathname)) {
          endLessonOpening();
        }
        if (locationPathRef.current !== path) return;
        const { pathname, search, hash } = window.location;
        locationPathRef.current = `${pathname}${search}${hash}`;
      });
    },
    [],
  );

  const navigateTo: NavigateTo = useCallback(
    (destination, options) => {
      const requestedPath = options?.exact
        ? destination
        : getDestinationPath(destination);
      const requestedPathname = normalizeNavigationPath(
        requestedPath.split(/[?#]/, 1)[0] || "/",
      );
      const isDiscussionsPath =
        requestedPathname === "/discussions" ||
        requestedPathname.startsWith("/discussions/");

      if (
        isDiscussionsPath &&
        authUserFetched &&
        !authUserError &&
        !activeUser
      ) {
        // Keep the confirmed signed-out state fresh so the login route can
        // render immediately without revalidating the same session query.
        queryClient.setQueryData(authKeys.me(), null);
        void navigate(
          buildLoginDialogPath(requestedPath, locationPathRef.current),
        );
        return;
      }

      // "Log in" from anywhere opens the pop-up over the page the visitor
      // is on (or the page the link was heading for), not a login page.
      if (requestedPathname === LOGIN_PATH) {
        const loginSearch = requestedPath.split("#", 1)[0]?.split("?")[1] ?? "";
        const loginReturnTo = new URLSearchParams(loginSearch).get("returnTo");
        const purpose = readLoginPurpose(loginSearch);
        const dialogPath = buildLoginDialogPath(
          loginReturnTo,
          locationPathRef.current,
          purpose,
        );
        // Over the page already shown: the pop-up goes up first and the
        // address follows once it has painted (see loginDialogIntent).
        // A purpose changes the pop-up's words, which it reads from the
        // address, so that one waits for the address.
        const overCurrentPage =
          normalizeNavigationPath(dialogPath.split(/[?#]/, 1)[0] || "/") ===
          normalizeNavigationPath(window.location.pathname);
        if (overCurrentPage && !purpose) {
          showLoginDialogAhead(dialogPath, () => void navigate(dialogPath));
          return;
        }
        void navigate(dialogPath);
        return;
      }

      const performNavigation = () => {
        const path = requestedPath;
        const activeLocationPath = locationPathRef.current;
        const navigationState = {
          ...readAcademyNavigationState(location.state),
        };
        // Of the item left. On the next page, Back would take the list's
        // search and filters away.
        delete navigationState[ITEM_STEP_KEY];
        // Read the menu afresh: the role may have been switched since the
        // last navigation, which is the only time the list above is rebuilt.
        const workspaceNavigationItems = getWorkspaceNavigationItems(
          activeUser,
          settingsDocked,
          navigationPermissionsRef.current,
        );
        const targetNavigationMatch = getNavigationMatch(
          path,
          workspaceNavigationItems,
        );
        if (targetNavigationMatch?.exact || options?.fromMenu) {
          delete navigationState[ACADEMY_NAVIGATION_ORIGIN_PATH];
          delete navigationState[ACADEMY_NAVIGATION_ORIGIN_SECTION];
        } else {
          const existingOriginPath =
            navigationState[ACADEMY_NAVIGATION_ORIGIN_PATH];
          const existingOriginSection =
            navigationState[ACADEMY_NAVIGATION_ORIGIN_SECTION];
          const originIsValid =
            typeof existingOriginPath === "string" &&
            existingOriginPath.startsWith("/") &&
            !existingOriginPath.startsWith("//") &&
            typeof existingOriginSection === "string" &&
            workspaceNavigationItems.some(
              ([label]) => label === existingOriginSection,
            );
          const sourceNavigationMatch = getNavigationMatch(
            activeLocationPath,
            workspaceNavigationItems,
          );
          const originSection = originIsValid
            ? existingOriginSection
            : (sourceNavigationMatch?.label ??
              (workspaceNavigationItems.some(
                ([label]) => label === route.section,
              )
                ? route.section
                : workspaceNavigationItems[0]?.[0]));
          if (originSection) {
            navigationState[ACADEMY_NAVIGATION_ORIGIN_PATH] = originIsValid
              ? existingOriginPath
              : activeLocationPath;
            navigationState[ACADEMY_NAVIGATION_ORIGIN_SECTION] = originSection;
          }
        }
        // A profile opened from a lesson remembers the lesson. Any other
        // move forgets it (a course's page goes back to the menu section).
        if (
          isPublicProfilePath(path) &&
          isLearningRoutePath(activeLocationPath)
        ) {
          navigationState[ACADEMY_NAVIGATION_LESSON_RETURN_PATH] =
            activeLocationPath;
        } else {
          delete navigationState[ACADEMY_NAVIGATION_LESSON_RETURN_PATH];
        }
        // An editor (Edit course, Edit lesson) remembers the page it was
        // opened from, for its Back; moving inside it keeps that page.
        const editorReturn = nextEditorReturn(
          activeLocationPath,
          path,
          navigationState,
          currentHistoryIndex(),
        );
        if (editorReturn) {
          navigationState[EDITOR_RETURN_STATE_KEY] = editorReturn.path;
          navigationState[EDITOR_RETURN_INDEX_KEY] = editorReturn.index;
        } else {
          delete navigationState[EDITOR_RETURN_STATE_KEY];
          delete navigationState[EDITOR_RETURN_INDEX_KEY];
        }
        if (
          !restoringPlayerRef.current &&
          shouldRestoreMiniPlayerForMatchingCourse({
            presentation: playerPresentationRef.current,
            activeCourseRouteKey: persistentPlayerRef.current?.courseRouteKey,
            requestedCourseRouteKey: getLearningCourseRouteKey(path),
            activeLesson: persistentPlayerRef.current?.selectedLesson,
            pickedLesson: options?.pickedLesson,
          })
        ) {
          restoreLearningMiniPlayerRef.current();
          return;
        }
        if (
          isSettingsPath(path) &&
          !isSettingsPath(locationPathRef.current) &&
          !isLessonOpenedFromSettings(locationPathRef.current)
        ) {
          const currentScrollPosition = readApplicationScrollPosition();
          settingsReturnLocationRef.current = {
            path: locationPathRef.current,
            ...currentScrollPosition,
          };
        }
        const sourcePath = locationPathRef.current;
        const sourcePosition =
          options?.sourceScrollPosition ?? readApplicationScrollPosition();
        const routeChanged =
          normalizeNavigationPath(path) !==
          normalizeNavigationPath(locationPathRef.current);
        const resetDestinationScroll =
          !options?.scrollPosition &&
          (options?.resetScroll ||
            (isSettingsPath(path) && !isSettingsPath(sourcePath)));
        const sourceStorageKey = getApplicationScrollStorageKey(
          sourcePath,
          options?.sourceScrollRestorationKey,
        );
        const destinationStorageKey = getApplicationScrollStorageKey(
          path,
          options?.scrollRestorationKey,
        );
        const sourceEntry: ApplicationScrollRestorationEntry = {
          position: sourcePosition,
          canRestoreScroll: options?.canRestoreScroll,
        };
        if (options?.captureScroll !== false) {
          applicationScrollPositionsRef.current.set(
            sourceStorageKey,
            sourceEntry,
          );
          if (sourceStorageKey !== sourcePath) {
            applicationScrollPositionsRef.current.set(sourcePath, sourceEntry);
          }
        }

        const hasScrollTransition =
          resetDestinationScroll ||
          options?.scrollRestorationKey !== undefined ||
          options?.sourceScrollRestorationKey !== undefined;

        if (!routeChanged) {
          if (!hasScrollTransition) return;

          const storedDestination = resetDestinationScroll
            ? undefined
            : applicationScrollPositionsRef.current.get(destinationStorageKey);
          const position = resetDestinationScroll
            ? { left: 0, top: 0 }
            : (options?.chooseScrollPosition?.(storedDestination?.position) ??
              storedDestination?.position ?? { left: 0, top: 0 });
          const restorePosition = () => {
            const shouldRestore =
              resetDestinationScroll ||
              options?.canRestoreScroll?.(position) !== false;
            scrollApplicationTo({
              ...(shouldRestore ? position : { left: 0, top: 0 }),
              behavior: "auto",
            });
          };
          restorePosition();
          window.requestAnimationFrame(restorePosition);
          return;
        }

        const storedDestination = resetDestinationScroll
          ? undefined
          : options?.scrollRestorationKey
            ? applicationScrollPositionsRef.current.get(destinationStorageKey)
            : applicationScrollPositionsRef.current.get(path);
        const position =
          options?.scrollPosition ??
          (resetDestinationScroll
            ? { left: 0, top: 0 }
            : options?.preserveScroll
              ? sourcePosition
              : (options?.chooseScrollPosition?.(storedDestination?.position) ??
                storedDestination?.position ?? { left: 0, top: 0 }));
        if (
          isLearningRoutePath(path) &&
          isLearningReturnCandidate(sourcePath)
        ) {
          // Only a page that is on screen has a scroll position worth
          // keeping; a page that was requested but never rendered keeps the
          // one it already had.
          rememberLearningReturnLocation(
            renderedLocationPathRef.current === sourcePath
              ? { path: sourcePath, ...sourcePosition }
              : { path: sourcePath },
          );
        }
        pendingScrollPositionRef.current = {
          destinationPath: path,
          sourcePath,
          position,
          canRestoreScroll: resetDestinationScroll
            ? undefined
            : (options?.canRestoreScroll ??
              storedDestination?.canRestoreScroll),
        };
        // Update synchronously so a second shortcut pressed before React's
        // route render still compares against the destination just requested.
        leavingLocationKeyRef.current = historyLocationKey();
        locationPathRef.current = path;
        followNavigation(
          path,
          navigate(path, {
            preventScrollReset: true,
            replace: options?.replace,
            state: navigationState,
          }),
        );
      };

      // From another page, the lesson page's loading state goes up now:
      // the route waits for the lesson page's code before it changes.
      // A lesson asked for again is opened, closed a moment ago or not.
      if (isLearningRoutePath(requestedPathname)) {
        closedLessonPathRef.current = null;
      }
      if (
        isLearningRoutePath(requestedPathname) &&
        !isLearningRoutePath(locationPathRef.current)
      ) {
        beginLessonOpening();
      }
      void autosyncManager.flushAll().then(performNavigation);
    },
    [
      activeUser,
      authUserError,
      authUserFetched,
      followNavigation,
      location.state,
      navigate,
      route.section,
      settingsDocked,
    ],
  );
  const navigateToRef = useRef(navigateTo);
  useLayoutEffect(() => {
    navigateToRef.current = navigateTo;
  }, [navigateTo]);
  const originSectionPath = workspaceNavigationItems.find(
    ([label]) => label === originSectionValue,
  )?.[2]?.routeLink;
  const originBackPath =
    hasValidNavigationOrigin &&
    route.kind === "course-overview" &&
    isLearningRoutePath(originPathValue as string)
      ? (originSectionPath ??
        getFallbackNavigationPath(location.pathname, workspaceNavigationItems))
      : (originPathValue as string);
  const navigateBackPath =
    lessonReturnPath ??
    (hasValidNavigationOrigin
      ? originBackPath
      : getFallbackNavigationPath(location.pathname, workspaceNavigationItems));

  const navigateBackToOrigin = useCallback(() => {
    // A lesson opened straight from its address is recorded as its own
    // origin. Going "back" from a course's page to it is what the reader
    // left, so the origin's menu section is gone to instead.
    navigateTo(navigateBackPath, { replace: true });
  }, [navigateBackPath, navigateTo]);
  const exitSettings = useCallback(() => {
    const destination = settingsReturnLocationRef.current;
    const sourcePath = locationPathRef.current;
    applicationScrollPositionsRef.current.set(sourcePath, {
      position: readApplicationScrollPosition(),
    });
    pendingScrollPositionRef.current = {
      destinationPath: destination.path,
      sourcePath,
      position: {
        left: destination.left,
        top: destination.top,
      },
    };
    leavingLocationKeyRef.current = historyLocationKey();
    locationPathRef.current = destination.path;
    void autosyncManager
      .flushAll()
      .then(() =>
        followNavigation(
          destination.path,
          navigate(destination.path, { preventScrollReset: true }),
        ),
      );
  }, [followNavigation, navigate]);

  useEffect(() => {
    const navigateByNumber = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditingShortcutTarget(event.target))
        return;

      const cycleDirection =
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        (event.key === "ArrowUp" || event.key === "ArrowDown")
          ? event.key === "ArrowDown"
            ? 1
            : -1
          : null;
      // Alt+1-9 while a lesson video has the number keys (settings >
      // Advanced), 1-9 everywhere else.
      const numberIndex =
        cycleDirection === null && event.altKey === sidebarNumberKeysNeedAlt()
          ? getNumberShortcutIndex(event)
          : null;
      if (cycleDirection === null && numberIndex === null) return;
      if (numberIndex !== null && !event.altKey && wasTypingJustNow()) return;
      // In an open menu, or on a list's own box, the number is the menu's.
      if (
        numberIndex !== null &&
        event.target instanceof Element &&
        event.target.closest("[role=menu], [role=listbox], [role=combobox]")
      )
        return;
      // Typed for a side panel's form, whose fields are locked as it saves.
      if (
        numberIndex !== null &&
        document.querySelector("[data-side-panel] form[aria-busy=true]")
      )
        return;
      if (isModalOpen("[data-coding-page]")) return;

      const storedWorkspaceRole = localStorage.getItem(
        getWorkspaceRoleStorageKey(activeUser?.id),
      );
      const userRoles = getUserRoles(activeUser);
      const rolePreference =
        storedWorkspaceRole === "creator" || storedWorkspaceRole === "student"
          ? storedWorkspaceRole
          : isStaffRole(userRoles)
            ? "creator"
            : "student";
      const navigationRole = resolveWorkspaceRole(userRoles, rolePreference);
      const navigationItems = getRoleNavigationItems(
        navigationRole,
        hasAdminRole(userRoles),
        {
          roles: userRoles ?? [],
          permissions: navigationPermissionsRef.current,
        },
      );
      const orderedNavigation = navigationItems.filter(
        ([label]) =>
          label !== "Settings" ||
          !normalizeSidebarDockItems(
            getInitialSidebarPreferences().dockItems,
          ).includes("settings"),
      );

      let destination: NavigationItemWithMetadata | undefined;
      if (cycleDirection !== null) {
        const cycleNavigation = orderedNavigation.filter(
          ([label]) => label !== "Logout",
        );
        if (cycleNavigation.length === 0) return;

        const currentPath = normalizeNavigationPath(
          locationPathRef.current.split(/[?#]/)[0] || "/",
        );
        let currentIndex = -1;
        let currentMatchLength = -1;
        cycleNavigation.forEach((item, index) => {
          const destinationPath = normalizeNavigationPath(
            getDestinationPath(getNavigationDestination(item)).split(
              /[?#]/,
            )[0] || "/",
          );
          const matches =
            destinationPath === "/"
              ? currentPath === "/"
              : currentPath === destinationPath ||
                currentPath.startsWith(`${destinationPath}/`);
          if (matches && destinationPath.length > currentMatchLength) {
            currentIndex = index;
            currentMatchLength = destinationPath.length;
          }
        });
        const nextIndex =
          currentIndex < 0
            ? cycleDirection > 0
              ? 0
              : cycleNavigation.length - 1
            : (currentIndex + cycleDirection + cycleNavigation.length) %
              cycleNavigation.length;
        destination = cycleNavigation[nextIndex];
      } else if (numberIndex !== null) {
        destination = orderedNavigation[numberIndex];
      }
      if (!destination) return;

      event.preventDefault();
      if (cycleDirection !== null) {
        if (numberNavigationTimerRef.current !== null) {
          window.clearTimeout(numberNavigationTimerRef.current);
          numberNavigationTimerRef.current = null;
        }
        openMenuSection(
          navigateToRef.current,
          getNavigationDestination(destination),
        );
        return;
      }

      if (numberNavigationTimerRef.current !== null) {
        window.clearTimeout(numberNavigationTimerRef.current);
      }
      numberNavigationTimerRef.current = window.setTimeout(() => {
        numberNavigationTimerRef.current = null;
        // Something may have opened over the page since the key.
        if (isModalOpen("[data-coding-page]")) return;
        openMenuSection(
          navigateToRef.current,
          getNavigationDestination(destination),
        );
      }, 60);
    };

    window.addEventListener("keydown", navigateByNumber, true);
    return () => {
      window.removeEventListener("keydown", navigateByNumber, true);
      if (numberNavigationTimerRef.current !== null) {
        window.clearTimeout(numberNavigationTimerRef.current);
      }
    };
  }, [activeUser]);

  const openCourse = useCallback(
    (course: Course | LearningCourse, options?: CourseOpenOptions) => {
      const courseRouteKey = getCourseRouteKey(course);
      const playerPath = options?.lessonNumber
        ? getCoursePlayerPath(courseRouteKey, options.lessonNumber)
        : `/learn/${encodeURIComponent(courseRouteKey)}${options?.preview ? "/1" : ""}`;
      const activePlayer = persistentPlayerRef.current;
      if (
        shouldRestoreMiniPlayerForMatchingCourse({
          presentation: playerPresentationRef.current,
          activeCourseRouteKey: activePlayer?.courseRouteKey,
          requestedCourseRouteKey: courseRouteKey,
        })
      ) {
        restoreLearningMiniPlayerRef.current();
        return;
      }
      if (activePlayer?.courseRouteKey === courseRouteKey) {
        navigateTo(activePlayer.lessonPath, { exact: true });
        return;
      }
      // Without the internet only a lesson kept here can open.
      if (isOffline()) {
        void import("../downloads/offlineCoursePath")
          .then((module) =>
            module.offlineCoursePath(courseRouteKey, options?.lessonNumber),
          )
          .catch(() => playerPath)
          .then((path) => navigateTo(path));
        return;
      }
      if (options?.autoplay) requestLessonAutoplay(courseRouteKey);
      navigateTo(playerPath);
    },
    [navigateTo],
  );

  const registerPersistentPlayer =
    useCallback<RegisterPersistentLearningPlayer>((registration) => {
      // Its page is on the way out: registering again would bring back the
      // player just closed (see `closeLearningMiniPlayer`).
      if (closedLessonPathRef.current === registration.lessonPath) {
        return () => {};
      }
      void loadPersistentLearningPlayerHost().catch(() => undefined);
      const token = Symbol("persistent-learning-player-registration");
      const restoreVersionAtRegistration = playerRestoreVersionRef.current;
      persistentRegistrationTokenRef.current = token;
      // An answer still on its way to the small player is not this lesson's.
      selectLessonTokenRef.current += 1;
      closePlayerOnLeaveRef.current = false;
      const existing = persistentPlayerRef.current;
      const resolvedRegistration =
        registration.playerProps.playbackBootstrap == null &&
        existing?.mediaKey === registration.mediaKey &&
        existing.playerProps.playbackBootstrap != null
          ? {
              ...registration,
              playerProps: {
                ...registration.playerProps,
                playbackBootstrap: existing.playerProps.playbackBootstrap,
                refreshPlaybackToken:
                  registration.playerProps.refreshPlaybackToken ??
                  existing.playerProps.refreshPlaybackToken,
                // The player already has all it needs: left "pending", it was swapped
                // for the waiting surface and started again (black for a second).
                playbackBootstrapPending: false,
              },
            }
          : registration;
      persistentPlayerRef.current = resolvedRegistration;
      setPersistentPlayer(resolvedRegistration);
      if (playerPresentationRef.current === "mini") {
        // Opening the learning route while the same (or another) course is
        // minimized should expand into the in-page player, not leave a hollow
        // lesson page with a stuck mini player.
        restoringPlayerRef.current = true;
        // The route effect commits this restore when the lesson page arrives
        // together with the route change. When the page mounts on a lesson
        // route that is already showing (it was unmounted for a moment, or
        // its code only just loaded), that effect has nothing to react to,
        // so the restore is committed here once this commit has settled.
        queueMicrotask(() => {
          if (
            persistentRegistrationTokenRef.current !== token ||
            !restoringPlayerRef.current ||
            playerPresentationRef.current !== "mini"
          ) {
            return;
          }
          commitPersistentPlayerRestoreRef.current();
        });
      } else {
        playerPresentationRef.current = "full";
        setPlayerPresentation("full");
      }
      if (getLearningMiniPlayerSnapshot()) {
        closeLearningMiniPlayerSession();
      }

      return () => {
        queueMicrotask(() => {
          if (persistentRegistrationTokenRef.current !== token) return;
          const current = persistentPlayerRef.current;
          if (!current) return;
          // A lesson with nothing to play or read has nothing to keep.
          const { playbackAccessError: shown } = current.playerProps;
          const isEmpty = shown?.kind === "notice" && !shown.article;
          if (
            closePlayerOnLeaveRef.current ||
            (isEmpty && playerPresentationRef.current === "full")
          ) {
            closePlayerOnLeaveRef.current = false;
            persistentRegistrationTokenRef.current = null;
            persistentPlayerRef.current = null;
            setPersistentPlayer(null);
            closeLearningMiniPlayerSession();
            return;
          }
          const detachedPlayer = { ...current, anchor: null };
          persistentPlayerRef.current = detachedPlayer;
          setPersistentPlayer(detachedPlayer);
          if (
            shouldDemoteDetachedPersistentPlayer({
              presentation: playerPresentationRef.current,
              restoreVersionAtRegistration,
              currentRestoreVersion: playerRestoreVersionRef.current,
            })
          ) {
            playerPresentationRef.current = "mini";
            setPlayerPresentation("mini");
          }
          // The page's own ask for the video went with the page, also one it
          // said was taking a while.
          const {
            lessonStage = "video",
            playbackAccessError,
            playbackBootstrapPending,
          } = detachedPlayer.playerProps;
          if (
            (playbackBootstrapPending || playbackAccessError?.failure?.late) &&
            lessonStage === "video" &&
            detachedPlayer.selectedLesson !== undefined
          ) {
            selectPersistentMiniPlayerLessonRef.current(
              detachedPlayer.selectedLesson,
              { retry: true },
            );
          }
        });
      };
    }, []);

  const openLearningMiniPlayer = useCallback(
    (session: LearningMiniPlayerSession) => {
      void loadLearningMiniPlayer().catch(() => undefined);
      playerPresentationRef.current = "mini";
      setPlayerPresentation("mini");
      openLearningMiniPlayerSession(session);
      // Go back to the page the player was opened from, exactly where the
      // learner left it.
      const returnLocation = getLearningReturnLocation();
      // That page is still in the history, under the lesson pages opened
      // since: step back to it, so the system Back button goes on to the
      // page before it, not into the lesson again (a push would leave the
      // lesson in between).
      const returnEntry = returnHistoryEntryRef.current;
      const historyIndex = (window.history.state as { idx?: unknown } | null)
        ?.idx;
      if (
        returnEntry?.path === returnLocation.path &&
        typeof historyIndex === "number" &&
        historyIndex > returnEntry.index
      ) {
        void navigate(returnEntry.index - historyIndex);
        return;
      }
      // Its place in the history is not known (the page was reloaded on the
      // lesson, or opened on it): take the lesson's own place, not a new one
      // above it, or Back returns to the lesson and the minimize loops.
      navigateTo(returnLocation.path, {
        exact: true,
        replace: true,
        scrollPosition: { left: returnLocation.left, top: returnLocation.top },
      });
    },
    [navigate, navigateTo],
  );

  // The in-page mini player changes lessons in place. The stored session is
  // kept on the lesson now playing, so a reload brings that lesson back
  // rather than the one that was minimized. A lesson that became small as its
  // page was left, not by the minimize button, has none yet: it gets one.
  useEffect(() => {
    if (playerPresentation !== "mini" || !persistentPlayer) return;
    const selectedLesson = persistentPlayer.selectedLesson;
    if (selectedLesson === undefined) return;
    const { playerProps } = persistentPlayer;
    const lesson = {
      mediaKey: persistentPlayer.mediaKey,
      selectedLesson,
      lessonTitle: playerProps.lessonTitle,
      lessonIndex: playerProps.lessonIndex,
      totalLessons: playerProps.totalLessons,
      lessonPath: persistentPlayer.lessonPath,
    };
    const manifestUrl = playerProps.playbackBootstrap?.manifestUrl;
    const readingArticle = playerProps.playbackAccessError?.article;
    if (!getLearningMiniPlayerSnapshot()) {
      // Its page is up: it is on its way to full size.
      if (persistentPlayer.anchor) return;
      // How it plays is stored as the page goes away.
      openLearningMiniPlayerSession({
        ...lesson,
        courseTitle: playerProps.courseTitle,
        courseSlug: persistentPlayer.courseSlug,
        returnPath: persistentPlayer.returnPath,
        currentTime: 0,
        muted: false,
        playbackRate: 1,
        playing: false,
        volume: 1,
        source: { src: manifestUrl ?? "" },
        reading: readingArticle
          ? { article: readingArticle, frameWidth: 640, scrollTop: 0 }
          : undefined,
      });
      return;
    }
    syncStoredLearningMiniPlayerLesson({
      ...lesson,
      manifestUrl,
      readingArticle,
    });
  }, [persistentPlayer, playerPresentation]);

  /**
   * Drops the player the shell keeps, and its "small" presentation with it.
   * Left "small" after a close, the next lesson opened was taken for that
   * small player expanding, and its title and discussion slid up from below.
   */
  const dropPersistentPlayer = useCallback(() => {
    selectLessonTokenRef.current += 1;
    persistentRegistrationTokenRef.current = null;
    persistentPlayerRef.current = null;
    setPersistentPlayer(null);
    restoringPlayerRef.current = false;
    playerPresentationRef.current = "full";
    setPlayerPresentation("full");
    closeLearningMiniPlayerSession();
  }, []);

  // Signed out, the small player stays and asks for a login, but its stored
  // copy goes: a refresh would show it to whoever uses the browser next.
  useEffect(() => onSignedOutHere(clearLearningMiniPlayerSession), []);

  /**
   * Closes the small player for good. Minimizing steps back through the
   * history, which lands a moment later (long, on a slow phone): a close in
   * that moment, with the lesson page still up, must not bring the lesson
   * back, and that page must not register it again.
   */
  const closeLearningMiniPlayer = useCallback(() => {
    const active = persistentPlayerRef.current;
    if (
      playerPresentationRef.current === "mini" &&
      active &&
      isLearningRoutePath(renderedLocationPathRef.current)
    ) {
      closedLessonPathRef.current = active.lessonPath;
    }
    dropPersistentPlayer();
    // No lesson is open now: a build that was waiting for that is taken
    // here, once the player has left the page. Without this a learner who
    // goes from lesson to lesson keeps the old player for days.
    if (!isLearningRoutePath(renderedLocationPathRef.current)) {
      window.setTimeout(takeWaitingBuild, 0);
    }
  }, [dropPersistentPlayer]);

  /**
   * A lesson page opened from the small player has its picture: the small
   * one goes. Still over a lesson page as the small one, it is finished as
   * an expand instead.
   */
  const finishLearningMiniPlayerHandoff = useCallback(() => {
    if (
      playerPresentationRef.current === "mini" &&
      persistentPlayerRef.current &&
      isLearningRoutePath(locationPathRef.current)
    ) {
      restoreLearningMiniPlayerRef.current();
      return;
    }
    closeLearningMiniPlayer();
  }, [closeLearningMiniPlayer]);

  const openPersistentPlayerCourseOverview = useCallback(() => {
    const slug =
      persistentPlayer?.courseSlug ?? persistentPlayer?.courseRouteKey;
    if (!slug) return;
    navigateTo(`/courses/${encodeURIComponent(slug)}/overview`);
  }, [
    navigateTo,
    persistentPlayer?.courseRouteKey,
    persistentPlayer?.courseSlug,
  ]);

  /**
   * "Unlock the course" on a locked lesson: the course page, where it is
   * bought, with no player left behind. Leaving a lesson otherwise keeps it
   * on in the corner, but a locked lesson has nothing to play, and the mini
   * player would sit over the page's pay button. From the lesson page the
   * player is closed as that page goes, so its video area is not emptied
   * before the course page arrives; from the mini player it is closed now.
   */
  const openCourseToUnlock = useCallback(
    (courseSlug: string) => {
      if (playerPresentationRef.current === "mini") {
        dropPersistentPlayer();
      } else if (persistentPlayerRef.current) {
        closePlayerOnLeaveRef.current = true;
      }
      navigateTo(`/courses/${encodeURIComponent(courseSlug)}/overview`);
    },
    [dropPersistentPlayer, navigateTo],
  );

  const unlockPersistentPlayerCourse = useCallback(() => {
    const slug =
      persistentPlayerRef.current?.courseSlug ??
      persistentPlayerRef.current?.courseRouteKey;
    if (slug) openCourseToUnlock(slug);
  }, [openCourseToUnlock]);

  const openPersistentPlayerLogin = useCallback(() => {
    const returnPath =
      persistentPlayerRef.current?.lessonPath ??
      getLearningMiniPlayerSnapshot()?.lessonPath ??
      locationPathRef.current;
    navigateTo(buildLoginPath(returnPath), { exact: true });
  }, [navigateTo]);

  selectPersistentMiniPlayerLessonRef.current = (
    lessonNumber: number,
    options,
  ) => {
    const current = persistentPlayerRef.current;
    if (!current || playerPresentationRef.current !== "mini") return;
    const retry = options?.retry === true;

    const courseSlug =
      current.courseSlug ??
      courseRouteKeyFromLessonPath(current.lessonPath) ??
      current.courseRouteKey;
    if (!courseSlug) return;

    const cachedBootstrap = courseSlug
      ? getCachedVideoPlaybackBootstrap({ courseSlug, lessonNumber })
      : null;

    const isProtected = Boolean(
      current.playerProps.protectedPlayback ||
      current.playerProps.playbackBootstrap != null,
    );

    if (!retry && (cachedBootstrap || !isProtected)) {
      const updated = applyPersistentMiniPlayerLessonChange(
        current,
        lessonNumber,
        {
          playbackBootstrap: cachedBootstrap,
          playbackSuspended: false,
        },
      );
      if (!updated) return;

      selectLessonTokenRef.current += 1;
      persistentPlayerRef.current = updated;
      setPersistentPlayer(updated);
      return;
    }

    const updated = retry
      ? {
          ...current,
          playerProps: {
            ...current.playerProps,
            playbackBootstrap: null,
            playbackBootstrapPending: true,
            playbackAccessError: null,
            playbackUnavailableMessage: null,
            playbackSuspended: true,
          },
        }
      : applyPersistentMiniPlayerLessonChange(current, lessonNumber, {
          playbackBootstrap: null,
          playbackSuspended: true,
        });
    if (!updated) return;

    // Only now: a tap that changes nothing (the lesson already loading, or a
    // locked one) leaves the answer on its way wanted.
    const token = ++selectLessonTokenRef.current;
    persistentPlayerRef.current = updated;
    setPersistentPlayer(updated);

    const generation = getPlaybackAnswersGeneration();
    const askAgainForNewViewer = () => {
      if (getPlaybackAnswersGeneration() === generation) return false;
      // The answer was asked for by the previous viewer.
      selectPersistentMiniPlayerLessonRef.current(lessonNumber, {
        retry: true,
      });
      return true;
    };

    const show = (request: ReturnType<typeof getVideoPlaybackBootstrap>) =>
      void request
        .then((bootstrap) => {
          if (selectLessonTokenRef.current !== token) return;
          if (askAgainForNewViewer()) return;
          const active = persistentPlayerRef.current;
          if (
            !active ||
            active.selectedLesson !== lessonNumber ||
            playerPresentationRef.current !== "mini"
          ) {
            return;
          }

          const withBootstrap: PersistentLearningPlayerRegistration = {
            ...active,
            playerProps: {
              ...active.playerProps,
              playbackBootstrap: bootstrap,
              playbackBootstrapPending: false,
              // As on the lesson page: an iPhone before iOS 17.1 is told why.
              playbackAccessError: cannotStreamLesson(bootstrap.manifestUrl)
                ? noMediaSourceNotice()
                : null,
              playbackUnavailableMessage: null,
              playbackSuspended: false,
              refreshPlaybackToken: () =>
                refreshVideoPlaybackToken({
                  courseSlug,
                  lessonNumber,
                  lessonId: bootstrap.lessonId,
                }),
            },
          };
          persistentPlayerRef.current = withBootstrap;
          setPersistentPlayer(withBootstrap);
        })
        .catch((error: unknown) => {
          if (selectLessonTokenRef.current !== token) return;
          if (askAgainForNewViewer()) return;
          const active = persistentPlayerRef.current;
          if (!active || active.selectedLesson !== lessonNumber) return;

          const bootstrapError =
            error instanceof VideoPlaybackBootstrapError ? error : null;
          const playbackAccessError =
            bootstrapError?.status === 401 ||
            bootstrapError?.code === "UNAUTHORIZED" ||
            bootstrapError?.code === "MFA_REQUIRED"
              ? {
                  kind: "login" as const,
                  message: "Log in to dive in",
                  actionLabel: "Log in",
                  onAction: openPersistentPlayerLogin,
                }
              : bootstrapError?.status === 403
                ? {
                    kind: "access" as const,
                    message:
                      "Join the course to unlock this lesson and all the rest.",
                    actionLabel: "Unlock the course",
                    onAction: unlockPersistentPlayerCourse,
                  }
                : bootstrapError?.code === "MEDIA_NOT_FOUND"
                  ? // The lesson has no video (its quiz was removed, say).
                    // That is not a failure and there is nothing to retry;
                    // the lesson page says the same.
                    NO_VIDEO_NOTICE
                  : {
                      ...videoPlaybackFailureNotice(error),
                      onAction: () =>
                        selectPersistentMiniPlayerLessonRef.current(
                          lessonNumber,
                          {
                            retry: true,
                          },
                        ),
                    };

          const withError: PersistentLearningPlayerRegistration = {
            ...active,
            playerProps: {
              ...active.playerProps,
              playbackBootstrapPending: false,
              playbackAccessError,
              playbackUnavailableMessage:
                playbackAccessError.kind === "retry"
                  ? (bootstrapError?.message ?? "Unable to prepare this video.")
                  : null,
              playbackSuspended: false,
            },
          };
          persistentPlayerRef.current = withError;
          setPersistentPlayer(withError);

          // As on the lesson page: an answer that comes after all is used.
          const { late } = toVideoPlaybackBootstrapError(error);
          if (late) show(late);
        });
    show(getVideoPlaybackBootstrap({ courseSlug, lessonNumber }));
  };

  const selectPersistentMiniPlayerLesson = useCallback(
    (lessonNumber: number) => {
      selectPersistentMiniPlayerLessonRef.current(lessonNumber);
    },
    [],
  );
  const retryPersistentMiniPlayerPlayback = useCallback(() => {
    const current = persistentPlayerRef.current;
    if (!current || current.selectedLesson === undefined) return;
    selectPersistentMiniPlayerLessonRef.current(current.selectedLesson, {
      retry: true,
    });
  }, []);
  // Access ended while the lesson plays in the corner: it says so there. On
  // its own page the lesson page does (see usePlaybackBootstrapState).
  useEffect(
    () =>
      onPlaybackAccessRefused((refused) => {
        const current = persistentPlayerRef.current;
        if (
          current &&
          playerPresentationRef.current === "mini" &&
          current.selectedLesson === refused.lessonNumber &&
          (current.courseSlug ??
            courseRouteKeyFromLessonPath(current.lessonPath) ??
            current.courseRouteKey) === refused.courseSlug
        ) {
          retryPersistentMiniPlayerPlayback();
        }
      }),
    [retryPersistentMiniPlayerPlayback],
  );

  // As the lesson page does, the small player asks again for a video the
  // connection failed, picked in it or before it, once the browser is back
  // online.
  const miniPlayerFailed =
    playerPresentation === "mini" &&
    mayPlayOnceOnline(
      persistentPlayer?.playerProps.playbackAccessError?.failure ?? null,
    );
  useEffect(() => {
    if (!miniPlayerFailed) return;
    window.addEventListener("online", retryPersistentMiniPlayerPlayback);
    return () =>
      window.removeEventListener("online", retryPersistentMiniPlayerPlayback);
  }, [miniPlayerFailed, retryPersistentMiniPlayerPlayback]);

  const mountLearningBackground = useCallback((deferred = true) => {
    if (deferred && learningBackgroundMountedRef.current) return;
    learningBackgroundMountedRef.current = true;
    const mount = () => setLearningBackgroundMounted(true);
    if (deferred) {
      startTransition(mount);
    } else {
      mount();
    }
  }, []);

  const unmountLearningBackground = useCallback(() => {
    if (!learningBackgroundMountedRef.current) return;
    learningBackgroundMountedRef.current = false;
    setLearningBackgroundMounted(false);
  }, []);

  const cancelLearningSurfaceMotion = useCallback(() => {
    surfaceMotionVersionRef.current += 1;
    if (surfaceMotionFrameRef.current !== null) {
      window.cancelAnimationFrame(surfaceMotionFrameRef.current);
      surfaceMotionFrameRef.current = null;
    }
    if (surfaceMotionTimerRef.current !== null) {
      window.clearTimeout(surfaceMotionTimerRef.current);
      surfaceMotionTimerRef.current = null;
    }
  }, []);

  const setLearningLessonContentMotionActive = useCallback(
    (active: boolean) => {
      const lessonContent = document.querySelector<HTMLElement>(
        "[data-learning-lesson-content]",
      );
      if (!lessonContent) return;
      lessonContent.inert = active;
      if (active) {
        lessonContent.style.pointerEvents = "none";
        lessonContent.style.willChange = "transform, opacity";
        return;
      }
      lessonContent.style.removeProperty("pointer-events");
      lessonContent.style.removeProperty("will-change");
    },
    [],
  );

  const applyLearningSurfaceMotion = useCallback(
    (
      offsetY: number,
      viewportHeight: number,
      phase: LessonPlayerMinimizeGestureState["phase"] | "restoring",
      forceMount = false,
      /**
       * How far a swipe has taken the video towards the mini player, 0 to
       * 1, while a finger is dragging it on a wide screen.
       */
      dragProgress?: number,
    ) => {
      const viewportTop = window.visualViewport?.offsetTop ?? 0;
      const playerBottom =
        document
          .querySelector<HTMLElement>("[data-learning-persistent-player]")
          ?.getBoundingClientRect().bottom ?? viewportTop + offsetY;
      const playerBottomViewportProgress = Math.min(
        1,
        Math.max(0, (playerBottom - viewportTop) / Math.max(1, viewportHeight)),
      );
      learningMotionFadeStartViewportProgressRef.current ??=
        playerBottomViewportProgress;
      const motion = getLearningBackgroundMotionState(
        playerBottom,
        viewportHeight,
        {
          contentFadeStartViewportProgress:
            learningMotionFadeStartViewportProgressRef.current,
          viewportTop,
        },
      );
      learningMotionOffsetYRef.current = offsetY;
      learningMotionViewportHeightRef.current = viewportHeight;
      // On a wide screen the video is short of the full height of the window,
      // so judging by where its bottom edge is brought the page behind in
      // at once, at half strength, the moment a swipe began. A swipe there
      // goes by its own progress instead: the page behind is prepared from
      // the start, so it is ready, but stays out of sight for the first
      // tenth of the swipe and then fades in. Swiped back up, it fades out
      // the same way and is gone before the video is home.
      const swipedOnWideScreen =
        dragProgress !== undefined && isDesktopLearningMinimizeViewport();
      // On a phone too the page behind is prepared from the start of a
      // swipe, although it is revealed by where the video is. Prepared only
      // once the video was well down, it was often not ready in time for a
      // quick flick and came in at once after the mini player had landed.
      if (forceMount || motion.shouldMount || dragProgress !== undefined) {
        mountLearningBackground();
      }
      const backgroundReveal = swipedOnWideScreen
        ? Math.min(
            1,
            Math.max(
              0,
              (dragProgress - SWIPE_BACKGROUND_REVEAL_START_PROGRESS) /
                (SWIPE_BACKGROUND_REVEAL_END_PROGRESS -
                  SWIPE_BACKGROUND_REVEAL_START_PROGRESS),
            ),
          )
        : motion.revealProgress;

      const motionStage = learningMotionStageRef.current;
      if (!motionStage) return;
      motionStage.style.setProperty(
        "--learning-background-reveal-duration",
        "0ms",
      );
      motionStage.style.setProperty(
        "--learning-background-reveal",
        String(backgroundReveal),
      );
      setLearningFrameReveal(motionStage, String(backgroundReveal), "0ms");
      motionStage.style.setProperty(
        "--learning-player-content-motion-duration",
        "0ms",
      );
      motionStage.style.setProperty(
        "--learning-player-content-opacity",
        isDesktopLearningMinimizeViewport()
          ? "1"
          : String(motion.contentOpacity),
      );
      motionStage.style.setProperty(
        "--learning-player-content-offset-y",
        isDesktopLearningMinimizeViewport() ? "0px" : `${offsetY.toFixed(3)}px`,
      );
      motionStage.dataset.learningPlayerMotion = phase;
    },
    [mountLearningBackground],
  );

  const animateLearningSurfaceMotion = useCallback(
    (
      fromOffsetY: number,
      toOffsetY: number,
      viewportHeight: number,
      phase: LessonPlayerMinimizeGestureState["phase"] | "restoring",
      onComplete?: () => void,
    ) => {
      cancelLearningSurfaceMotion();
      const forceMount = phase === "settling-mini" || phase === "restoring";
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        applyLearningSurfaceMotion(
          toOffsetY,
          viewportHeight,
          phase,
          forceMount,
        );
        onComplete?.();
        return;
      }

      const version = surfaceMotionVersionRef.current;
      if (isDesktopLearningMinimizeViewport()) {
        // Desktop motion is always a timed settle, so the page behind the
        // player gets one CSS opacity transition instead of a value written
        // on every frame. The compositor runs it, nothing is measured, and
        // the stage's custom properties (which restyle the whole app when
        // they change) are written once.
        learningMotionOffsetYRef.current = toOffsetY;
        learningMotionViewportHeightRef.current = viewportHeight;
        if (forceMount) mountLearningBackground();
        const motionStage = learningMotionStageRef.current;
        if (motionStage) {
          motionStage.style.setProperty(
            "--learning-background-reveal-duration",
            `${LEARNING_PLAYER_MOTION_DURATION_MS}ms`,
          );
          // Minimizing reveals the page behind the player; restoring and
          // settling back cover it again.
          motionStage.style.setProperty(
            "--learning-background-reveal",
            toOffsetY > fromOffsetY ? "1" : "0",
          );
          setLearningFrameReveal(
            motionStage,
            toOffsetY > fromOffsetY ? "1" : "0",
            `${LEARNING_PLAYER_MOTION_DURATION_MS}ms`,
          );
          motionStage.dataset.learningPlayerMotion = phase;
        }
        surfaceMotionTimerRef.current = window.setTimeout(() => {
          if (surfaceMotionVersionRef.current !== version) return;
          surfaceMotionTimerRef.current = null;
          onComplete?.();
        }, LEARNING_PLAYER_MOTION_DURATION_MS + 80);
        return;
      }

      const startedAt = performance.now();
      const complete = () => {
        if (surfaceMotionVersionRef.current !== version) return;
        if (surfaceMotionFrameRef.current !== null) {
          window.cancelAnimationFrame(surfaceMotionFrameRef.current);
          surfaceMotionFrameRef.current = null;
        }
        if (surfaceMotionTimerRef.current !== null) {
          window.clearTimeout(surfaceMotionTimerRef.current);
          surfaceMotionTimerRef.current = null;
        }
        applyLearningSurfaceMotion(
          toOffsetY,
          viewportHeight,
          phase,
          forceMount,
        );
        onComplete?.();
      };
      const tick = (timestamp: number) => {
        if (surfaceMotionVersionRef.current !== version) return;
        const elapsedProgress = Math.min(
          1,
          Math.max(
            0,
            (timestamp - startedAt) / LEARNING_PLAYER_MOTION_DURATION_MS,
          ),
        );
        const easedProgress = easeLearningPlayerMotionProgress(elapsedProgress);
        applyLearningSurfaceMotion(
          fromOffsetY + (toOffsetY - fromOffsetY) * easedProgress,
          viewportHeight,
          phase,
          forceMount,
        );
        if (elapsedProgress >= 1) {
          complete();
          return;
        }
        surfaceMotionFrameRef.current = window.requestAnimationFrame(tick);
      };

      applyLearningSurfaceMotion(
        fromOffsetY,
        viewportHeight,
        phase,
        forceMount,
      );
      surfaceMotionFrameRef.current = window.requestAnimationFrame(tick);
      surfaceMotionTimerRef.current = window.setTimeout(
        complete,
        LEARNING_PLAYER_MOTION_DURATION_MS + 80,
      );
    },
    [
      applyLearningSurfaceMotion,
      cancelLearningSurfaceMotion,
      mountLearningBackground,
    ],
  );

  const finishLearningPlayerRestoreMotion = useCallback(() => {
    cancelLearningSurfaceMotion();
    restoringPlayerRef.current = false;
    const motionStage = learningMotionStageRef.current;
    if (motionStage) clearLearningPlayerMotionProperties(motionStage);
    unmountLearningBackground();
    learningMotionOffsetYRef.current = 0;
    setLearningLessonContentMotionActive(false);
  }, [
    cancelLearningSurfaceMotion,
    setLearningLessonContentMotionActive,
    unmountLearningBackground,
  ]);

  const commitPersistentPlayerRestore = useCallback(() => {
    if (!restoringPlayerRef.current) return;
    playerPresentationRef.current = "full";
    setPlayerPresentation("full");
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const restoreOffsetY = Math.max(
      learningMotionOffsetYRef.current,
      viewportHeight * LEARNING_BACKGROUND_REVEAL_END_VIEWPORT_PROGRESS,
    );
    setLearningLessonContentMotionActive(true);
    animateLearningSurfaceMotion(
      restoreOffsetY,
      0,
      viewportHeight,
      "restoring",
      finishLearningPlayerRestoreMotion,
    );
  }, [
    animateLearningSurfaceMotion,
    finishLearningPlayerRestoreMotion,
    setLearningLessonContentMotionActive,
  ]);

  commitPersistentPlayerRestoreRef.current = commitPersistentPlayerRestore;

  const handleLearningPlayerMinimizeGestureChange = useCallback(
    (state: LessonPlayerMinimizeGestureState) => {
      if (state.phase === "idle" && playerPresentationRef.current === "mini") {
        return;
      }
      if (state.phase !== "idle" && restoringPlayerRef.current) {
        finishLearningPlayerRestoreMotion();
      }
      const viewportHeight =
        window.visualViewport?.height ?? window.innerHeight;
      const motionStage = learningMotionStageRef.current;
      if (!motionStage) return;
      if (state.phase === "idle") {
        // Idle with the full player showing also ends any restore that was
        // still winding down.
        restoringPlayerRef.current = false;
        cancelLearningSurfaceMotion();
        clearLearningPlayerMotionProperties(motionStage);
        unmountLearningBackground();
        learningMotionOffsetYRef.current = 0;
        learningMotionFadeStartViewportProgressRef.current = null;
        setLearningLessonContentMotionActive(false);
        return;
      }

      setLearningLessonContentMotionActive(true);
      if (state.phase === "dragging") {
        if (learningMotionOffsetYRef.current === 0) {
          learningMotionFadeStartViewportProgressRef.current = null;
        }
        cancelLearningSurfaceMotion();
        applyLearningSurfaceMotion(
          state.offsetY,
          viewportHeight,
          state.phase,
          false,
          state.progress,
        );
        return;
      }
      animateLearningSurfaceMotion(
        learningMotionOffsetYRef.current,
        state.offsetY,
        viewportHeight,
        state.phase,
      );
    },
    [
      animateLearningSurfaceMotion,
      applyLearningSurfaceMotion,
      cancelLearningSurfaceMotion,
      finishLearningPlayerRestoreMotion,
      setLearningLessonContentMotionActive,
      unmountLearningBackground,
    ],
  );

  useEffect(
    () => () => {
      cancelLearningSurfaceMotion();
      const motionStage = learningMotionStageRef.current;
      if (motionStage) clearLearningPlayerMotionProperties(motionStage);
      // Remove properties left on the root by an older hot-reloaded build.
      clearLearningPlayerMotionProperties(document.documentElement);
    },
    [cancelLearningSurfaceMotion],
  );

  useLayoutEffect(() => {
    if (route.kind === "learning") return;
    cancelLearningSurfaceMotion();
    const motionStage = learningMotionStageRef.current;
    if (motionStage) clearLearningPlayerMotionProperties(motionStage);
    unmountLearningBackground();
  }, [cancelLearningSurfaceMotion, route.kind, unmountLearningBackground]);

  useLayoutEffect(() => {
    if (route.kind !== "learning" || !restoringPlayerRef.current) return;
    // Keep the persistent player in its mini presentation until the learning
    // route (including the title and comments) is mounted. The player and the
    // lesson surface can then run the same edge-driven motion in reverse from
    // their very first frame.
    commitPersistentPlayerRestore();
  }, [commitPersistentPlayerRestore, route.kind]);

  useEffect(
    () => () => finishLearningPlayerRestoreMotion(),
    [finishLearningPlayerRestoreMotion],
  );

  const openStandaloneMiniPlayerCourseOverview = useCallback(() => {
    const slug = learningMiniPlayer?.courseSlug;
    if (!slug) return;
    navigateTo(`/courses/${encodeURIComponent(slug)}/overview`);
  }, [learningMiniPlayer?.courseSlug, navigateTo]);

  const restoreLearningMiniPlayer = useCallback(() => {
    const activePlayer = persistentPlayerRef.current;
    // Minimized on a challenge's day, which has a page of its own.
    const challengeDay = activePlayer
      ? undefined
      : learningMiniPlayer?.lessonPath;
    if (challengeDay?.startsWith("/challenge/")) {
      navigateTo(challengeDay, { exact: true });
      return;
    }
    const lessonPath = resolveLearningMiniPlayerLessonPath({
      courseRouteKey:
        activePlayer?.courseRouteKey ?? learningMiniPlayer?.courseSlug,
      lessonNumber:
        activePlayer?.selectedLesson ?? learningMiniPlayer?.selectedLesson,
      lessonPath: activePlayer?.lessonPath ?? learningMiniPlayer?.lessonPath,
    });
    if (!lessonPath) return;
    // Read before the motion below changes the page (see
    // `sourceScrollPosition`): read after it, this one measure restyled the
    // whole page being left, 1.7 s on a slow computer.
    const sourceScrollPosition = readApplicationScrollPosition();
    // The video opens at its full height, not at one it had been dragged
    // down to before it was minimized.
    resetLessonPlayerHeight();
    // A route unmount queues the outgoing registration cleanup. Mark this
    // restore before navigating so that stale cleanup cannot turn the player
    // back into a mini player after the first touch already restored it.
    playerRestoreVersionRef.current += 1;
    if (persistentPlayerRef.current) {
      finishLearningPlayerRestoreMotion();
      restoringPlayerRef.current = true;
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        mountLearningBackground(false);
        const motionStage = learningMotionStageRef.current;
        if (motionStage) {
          motionStage.dataset.learningPlayerRestoring = "true";
          const viewportHeight =
            learningMotionViewportHeightRef.current ||
            window.visualViewport?.height ||
            window.innerHeight;
          applyLearningSurfaceMotion(
            Math.max(
              learningMotionOffsetYRef.current,
              viewportHeight * LEARNING_BACKGROUND_REVEAL_END_VIEWPORT_PROGRESS,
            ),
            viewportHeight,
            "restoring",
            true,
          );
        }
      }
    }
    // The lesson page counts as "already here" while it is still the page
    // on screen, even if a navigation away from it has been requested: a
    // minimize asks to leave, and an expand right behind it cancels that
    // before the route ever changes. Without this the route never changes,
    // so nothing would switch the player back to the page.
    const alreadyOnLearningRoute =
      isLearningRoutePath(locationPathRef.current) ||
      isLearningRoutePath(renderedLocationPathRef.current);
    navigateTo(lessonPath, { exact: true, sourceScrollPosition });
    if (alreadyOnLearningRoute) {
      commitPersistentPlayerRestore();
    }
  }, [
    applyLearningSurfaceMotion,
    commitPersistentPlayerRestore,
    finishLearningPlayerRestoreMotion,
    learningMiniPlayer,
    mountLearningBackground,
    navigateTo,
  ]);
  restoreLearningMiniPlayerRef.current = restoreLearningMiniPlayer;

  const onLearningRoute = route.kind === "learning";
  const learningBackgroundSurface =
    onLearningRoute && learningBackgroundMounted
      ? resolveLearningBackgroundSurface(learningReturnLocation.path)
      : null;
  const learningBackground = learningBackgroundSurface
    ? {
        ...learningBackgroundSurface,
        scrollLeft: learningReturnLocation.left,
        scrollTop: learningReturnLocation.top,
      }
    : null;
  // While a lesson fills the screen the shell keeps pointing at the page the
  // player was opened from.
  const learningOriginSection =
    onLearningRoute &&
    workspaceNavigationItems.some(
      ([label]) => label === learningReturnLocation.section,
    )
      ? learningReturnLocation.section
      : null;

  return (
    <AcademyRouteGuard>
      <ProfileNavigationProvider value={navigateTo}>
        <TabHistoryProvider>
          <CoursesPage
            cataloguePathname={location.pathname}
            routeCatalogueEnrollmentFilter={getStudentCatalogueEnrollmentFilterFromPath(
              learningBackground?.pathname ?? location.pathname,
            )}
            initialPublishedCoursePage={
              staticCourseRouteData?.publishedCoursePage
            }
            initialPublishedCoursePageNeedsRefresh={
              staticCourseRouteData?.publishedCoursePageNeedsRefresh
            }
            initialCourseCurriculum={staticCourseRouteData?.courseCurriculum}
            initialGuestHomePage={staticCourseRouteData?.guestHomePage}
            initialGuestHomeCopy={staticCourseRouteData?.guestHomeCopy}
            page={route.page}
            section={activeRouteSection}
            settingsTab={route.settingsTab}
            platformTab={route.platformTab}
            analyticsTab={route.analyticsTab}
            showPageBackButton={showRouteBackButton}
            discussionTab={route.discussionTab}
            courseSlug={courseSlug}
            quizId={quizId}
            assignmentId={assignmentId}
            username={username}
            couponId={couponId}
            workshopId={workshopId}
            workshopSlug={workshopSlug}
            miniPlayerCourseId={resolveMiniPlayerCourseId({
              presentation: playerPresentation,
              persistentCourseRouteKey: persistentPlayer?.courseRouteKey,
              persistentCourseSlug: persistentPlayer?.courseSlug,
              persistentLessonPath: persistentPlayer?.lessonPath,
              miniPlayerCourseSlug: learningMiniPlayer?.courseSlug,
              miniPlayerLessonPath: learningMiniPlayer?.lessonPath,
            })}
            learningBackground={learningBackground}
            learningOriginSection={learningOriginSection}
            learningMotionStageRef={learningMotionStageRef}
            onNavigatePage={navigateTo}
            onNavigateBack={navigateBackToOrigin}
            onCloseMiniPlayer={dropPersistentPlayer}
            navigateBackPath={navigateBackPath}
            navigateBackSection={
              lessonReturnPath
                ? LESSON_RETURN_LABEL
                : hasValidNavigationOrigin
                  ? (originSectionValue as string)
                  : undefined
            }
            onExitSettings={exitSettings}
            onOpenCourse={openCourse}
            renderMain={
              route.kind === "learning"
                ? ({ mobileBottomNavigation }) => (
                    <Outlet
                      context={
                        {
                          mobileBottomNavigation,
                          navigateTo,
                          onLearningPlayerMinimizeGestureChange:
                            handleLearningPlayerMinimizeGestureChange,
                          onMiniPlayerRestoreReady:
                            finishLearningMiniPlayerHandoff,
                          openLearningMiniPlayer,
                          openCourseToUnlock,
                          persistentPlayerMounted: Boolean(persistentPlayer),
                          registerPersistentPlayer,
                        } satisfies AcademyOutletContext
                      }
                    />
                  )
                : null
            }
          />
          {persistentPlayer ? (
            <Suspense fallback={null}>
              <PersistentLearningPlayerHost
                player={persistentPlayer}
                presentation={playerPresentation}
                onClose={closeLearningMiniPlayer}
                onRestore={restoreLearningMiniPlayer}
                onSelectMiniPlayerLesson={selectPersistentMiniPlayerLesson}
                onRetryMiniPlayerPlayback={retryPersistentMiniPlayerPlayback}
                onOpenCourseOverview={openPersistentPlayerCourseOverview}
              />
            </Suspense>
          ) : learningMiniPlayer ? (
            <Suspense fallback={null}>
              <LearningMiniPlayer
                session={learningMiniPlayer}
                onClose={closeLearningMiniPlayer}
                onLogin={openPersistentPlayerLogin}
                onRestore={restoreLearningMiniPlayer}
                onOpenCourseOverview={openStandaloneMiniPlayerCourseOverview}
              />
            </Suspense>
          ) : null}
          <LessonOpeningOverlay
            suppressed={
              onLearningRoute ||
              Boolean(persistentPlayer) ||
              Boolean(learningMiniPlayer)
            }
          />
          <LoginDialogHost />
          <ShortcutsHost />
          <ProfilePreviewHost />
        </TabHistoryProvider>
      </ProfileNavigationProvider>
    </AcademyRouteGuard>
  );
}
