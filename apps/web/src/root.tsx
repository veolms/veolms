import { OctopusIllustration } from "./components/OctopusIllustration";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  PrefetchPageLinks,
  Scripts,
  useLocation,
  useMatches,
  useRouteError,
} from "react-router";
import type { Route } from "./+types/root";
import { installTabFocusVisibility } from "./accessibility/tabFocusVisibility";
import { registerSegmentCacheReclaimer } from "./learning/player/segmentCacheReclaimer";
import { useTruncatedTextTitles } from "./shell/useTruncatedTextTitles";
import { appBaseStylesheet } from "./appStylesheet";
import manropeFontUrl from "./assets/fonts/manrope-core.woff2?url";
import procodrrLogoMark from "./assets/procodrr-logo-mark.svg";
import { getLearningPlayerBootstrapScript } from "./learning/learningPlayerPreferences";
import { getPlayerThemeBootstrapScript } from "./learning/player/playerThemeEarlyState";
import {
  applyLearningShellToDocument,
  getInitialLearningShellState,
  getLearningShellBootstrapScript,
} from "./learning/learningShellPreferences";
import {
  EARLY_HLS_PRELOAD_URL_PLACEHOLDER,
  getEarlyHlsPreloadInlineScript,
} from "./learning/learningHlsBootstrap";
import { getVideoPlaybackCdnOrigin } from "./learning/videoPlaybackBootstrap";
import {
  installChunkReloadHandler,
  isChunkLoadError,
  reloadOnceForNewBuild,
  takeWaitingBuild,
} from "./lib/chunk-reload";
import { onBackOnline } from "./lib/connection";
import { useOnlineStatus } from "./lib/useOnlineStatus";
import { QueryProvider } from "./providers/query-provider";
import { KeptSubmits } from "./coding-practice/learner/KeptSubmits";
import { forgetDeviceCopies } from "./store/accountBrowserState";
import {
  hasActiveLessonVideoUpload,
  subscribeLessonVideoUploads,
} from "./store/lessonVideoUploads";
import { getCurrentUserHeadStartScript } from "./services/auth/currentUserHeadStart";
import { ReadingModeEffects } from "./reading-mode/ReadingModeEffects";
import { EditorTheme } from "./shell/EditorTheme";
import { WaitingActions } from "./shell/WaitingActions";
import { getSessionPresenceBootstrapScript } from "./store/sessionPresence";
import { getProfileHintBootstrapScript } from "./shell/profileHintEarlyState";
import { getOutdatedBrowserScript } from "./shell/outdatedBrowser";
import { getTrailingDotHostRedirectScript } from "./shell/trailingDotHost";
import { getCutoutSideScript } from "./shell/cutoutSide";
import { getLegacyBrowserSupportScript } from "./shell/legacyBrowserSupport";
import { getIosViewportScaleScript } from "./shell/iosViewportScale";
import { getNavigationOriginBootstrapScript } from "./routing/navigationOriginEarlyState";
import { opensLessonPlayer } from "./routing/routeAccess";
import { getLessonMenuSectionBootstrapScript } from "./shell/lessonMenuEarlyState";
import { getCourseCardsEarlyStateBootstrapScript } from "./courses/courseCardEarlyState";
import { getCoursePricesEarlyBootstrapScript } from "./courses/coursePricesEarlyState";
import { getLearnerStartedBootstrapScript } from "./home/learner/learnerCoursesSubtitle";
import { getHomeHintBootstrapScript } from "./store/homeHint";
import { getStartupModulesScript } from "./bootstrap/startupModules";
import { getBootWatchdogScript } from "./bootstrap/bootWatchdog";
import { getWorkerUpdateScript } from "./bootstrap/workerUpdate";
import { getLearnerHomeSnapshotBootstrapScript } from "./home/learner/learnerHomeSnapshot";
import { getPlaybackBootstrapHeadStartScript } from "./learning/playbackBootstrapHeadStart";
import { getPriceRegionBootstrapScript } from "./courses/priceRegion";
import { getCurriculumEarlyScrollScript } from "./learning/curriculumEarlyScroll";
import { getLessonPageEarlyStateScript } from "./learning/lessonPageEarlyState";
import { getApiBaseUrl } from "./lib/api-client";
import { markLessonPlaying } from "./lib/lesson-playing";
import { markPageScrolling } from "./lib/page-scrolling";
import { markSoftwareRendering } from "./lib/software-rendering";
import { getReadingModeBootstrapScript } from "./reading-mode/readingModePreferences";
import {
  getControlRadiusBootstrapScript,
  getScrollbarBootstrapScript,
  getSurfaceDepthBootstrapScript,
} from "./settings/settingsPreferences";
import { useCurrentUser } from "./services/auth";
import {
  applySidebarShellToDocument,
  getInitialSidebarShellState,
  getSidebarCollapsedMarkupBootstrapScript,
  getSidebarPresentationBootstrapScript,
  getSidebarShellBootstrapScript,
} from "./shell/sidebarPreferences";
import {
  defaultAcademyPaletteStyles,
  getAcademyPaletteStylesheetBootstrapScript,
} from "./shell/academyPaletteStyles";
import { AuthPageFrame } from "./auth/AuthPageFrame";
import { GlobalGoogleOneTap } from "./auth/GoogleOneTap";
import { AnalyticsPageViews } from "./lib/AnalyticsPageViews";
import { VisitCapture } from "./campaign/VisitCapture";
import { AnalyticsIdentity } from "./lib/AnalyticsIdentity";
import { NotificationTapHandler } from "./notifications/NotificationTapHandler";
import { SystemBarsSync } from "./system-bars/SystemBarsSync";
import { PushDeviceRegistration } from "./notifications/PushDeviceRegistration";
import {
  OAUTH_REDIRECT_RESULT_STORAGE_KEY,
  getOauthDialogReturnScript,
} from "./auth/oauthFlow";
import { getLoginDialogSnapshotScript } from "./auth/loginDialogSnapshot";
import { getOauthPopupHandoffScript } from "./auth/oauthPopup";
import { AppLoadingScreen } from "./bootstrap/AppLoadingScreen";
import { getAppearanceBootstrapScript } from "./store/appearanceDefaults";
import { getCustomThemeBootstrapScript } from "./custom-themes/customThemeBootstrap";
import { getAppFontBootstrapScript } from "./settings/appFont";
import { APP_FONT_FILES } from "./settings/appFontFiles";
import {
  ACADEMY_THEME_VERSION,
  DEFAULT_ACADEMY_THEME,
  academyThemes,
} from "./themes";
import { useRememberAppPage } from "./legal/legalReturn";
import { NativeBridgeProvider } from "@veolms/react-webview-bridge";
import {
  NATIVE_BRIDGE_NAME,
  NATIVE_BRIDGE_OPTIONS,
  getPlatform,
} from "./native-bridge";

interface LayoutProps {
  children: ReactNode;
}

const videoPlaybackCdnOrigin = getVideoPlaybackCdnOrigin();
// The API lives on its own origin in deployed builds. Opening that connection
// while the document loads keeps the first API request (the session check)
// from paying for DNS and TLS on top of its own round trip.
const apiOrigin = (() => {
  try {
    const configured = import.meta.env.VITE_API_BASE_URL;
    return configured && /^https?:\/\//u.test(configured)
      ? new URL(configured).origin
      : null;
  } catch {
    return null;
  }
})();
// The visitor's own light/dark mode and colour theme, or the academy's
// defaults (Platform > Appearance), before the first paint.
const appearanceBootstrapScript = getAppearanceBootstrapScript({
  themeIds: academyThemes.map(({ id }) => id),
  firstThemeId: DEFAULT_ACADEMY_THEME,
  themeVersion: ACADEMY_THEME_VERSION,
});
const customThemeBootstrapScript = getCustomThemeBootstrapScript();

const DEFAULT_ROOT_ATTRIBUTES: Record<string, string> = {
  lang: "en",
  "data-theme": "dark",
  "data-palette": DEFAULT_ACADEMY_THEME,
  "data-reading-mode": "false",
  "data-reading-mode-texture": "false",
  "data-reading-mode-temperature": "false",
  "data-reading-mode-colors": "full",
  "data-page-tab-colors": "follow-sidebar",
  "data-content-layout": "framed",
  "data-sidebar-header-layout": "inline",
  "data-sidebar-glow": "theme",
  "data-sidebar-glow-shape": "circle",
  "data-elevated-surfaces": "true",
  "data-hide-scrollbars": "true",
  "data-scrollbar-style": "theme",
  "data-sidebar-menu-elevation": "true",
  "data-sidebar-state": "expanded",
  "data-navigation-layout": "wide",
  "data-learning-curriculum-state": "expanded",
  "data-player-autoplay": "on",
  "data-player-muted": "false",
  "data-player-playback-rate": "1",
  "data-player-volume": "1",
  "data-collapsed-tooltips": "true",
  "data-collapsed-sidebar-logo": "true",
  "data-active-fill": "true",
  "data-control-radius": "balanced",
  "data-app-hydrated": "false",
  "data-tab-navigation": "false",
};

// Marks a mounted page puts on the root and takes off as it closes. No head
// script sets them, so the snapshot never takes them: after a crash on such a
// page, the new Layout would otherwise write the mark back for good.
const PAGE_OWNED_ATTRIBUTES = new Set([
  "data-chat-page",
  "data-course-wizard-active",
]);

type InitialLayoutDomState = {
  rootAttributes: Record<string, string>;
  rootStyle: Record<string, string>;
  bodyAttributes: Record<string, string>;
};

const getInitialLayoutDomState = (): InitialLayoutDomState => {
  if (typeof document === "undefined") {
    return {
      rootAttributes: DEFAULT_ROOT_ATTRIBUTES,
      rootStyle: {},
      bodyAttributes: {},
    };
  }

  const rootAttributes = { ...DEFAULT_ROOT_ATTRIBUTES };
  const rootStyle: Record<string, string> = {};
  for (const attribute of Array.from(document.documentElement.attributes)) {
    if (attribute.name === "style") {
      for (
        let index = 0;
        index < document.documentElement.style.length;
        index++
      ) {
        const property = document.documentElement.style.item(index);
        if (property) {
          rootStyle[property] =
            document.documentElement.style.getPropertyValue(property);
        }
      }
      continue;
    }
    if (PAGE_OWNED_ATTRIBUTES.has(attribute.name)) continue;
    rootAttributes[attribute.name === "class" ? "className" : attribute.name] =
      attribute.value;
  }

  const bodyAttributes: Record<string, string> = {};
  if (document.body) {
    for (const attribute of Array.from(document.body.attributes)) {
      if (attribute.name === "style") continue;
      bodyAttributes[
        attribute.name === "class" ? "className" : attribute.name
      ] = attribute.value;
    }
  }

  return {
    rootAttributes,
    rootStyle,
    bodyAttributes,
  };
};
// Shared HTML shell wrapping both the academy and authentication routes.
export function Layout({ children }: LayoutProps) {
  const { pathname, search } = useLocation();
  // The legal pages' Back button returns to the last app page.
  useRememberAppPage(pathname, search);
  const isPublicRoute =
    pathname === "/login" ||
    pathname === "/mfa-setup" ||
    pathname === "/register" ||
    pathname === "/auth/callback";
  const shouldPreloadAcademyRoute = import.meta.env.DEV && !isPublicRoute;

  // The preference scripts run before hydration so they can prevent visual
  // flashes. Snapshot the already-mutated document into React's first render;
  // the server uses the deterministic defaults above.
  //
  // Once, never again. Pages mark the root while they are open (Chats takes
  // the page's padding off with `data-chat-page`). Read again in the render
  // that leaves such a page, the mark was still there, and React wrote it
  // back after the page had removed it: Home and Discussions then had no
  // space at their edges until a reload.
  const [initialLayoutDomState] = useState(getInitialLayoutDomState);

  return (
    <html
      lang="en"
      data-theme="dark"
      data-palette={DEFAULT_ACADEMY_THEME}
      data-reading-mode="false"
      data-reading-mode-texture="false"
      data-reading-mode-temperature="false"
      data-reading-mode-colors="full"
      data-page-tab-colors="follow-sidebar"
      data-content-layout="framed"
      data-sidebar-header-layout="inline"
      data-sidebar-glow="theme"
      data-sidebar-glow-shape="circle"
      data-elevated-surfaces="true"
      data-hide-scrollbars="true"
      data-scrollbar-style="theme"
      data-sidebar-menu-elevation="true"
      data-sidebar-state="expanded"
      data-navigation-layout="wide"
      data-learning-curriculum-state="expanded"
      data-player-autoplay="on"
      data-player-muted="false"
      data-player-playback-rate="1"
      data-player-volume="1"
      data-collapsed-tooltips="true"
      data-collapsed-sidebar-logo="true"
      data-active-fill="true"
      data-control-radius="balanced"
      data-app-hydrated="false"
      data-tab-navigation="false"
      {...initialLayoutDomState.rootAttributes}
      style={initialLayoutDomState.rootStyle}
      // The head preference scripts must mutate the root before first paint;
      // those client-only values cannot be present in SSR HTML.
      suppressHydrationWarning
    >
      <head>
        <meta charSet="UTF-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content"
        />
        {/* First, before any stylesheet or script: a browser the app cannot
            run in is shown an update page instead (outdatedBrowser.ts), and
            older browsers get their fallbacks (legacyBrowserSupport.ts). */}
        <script
          dangerouslySetInnerHTML={{
            __html: getTrailingDotHostRedirectScript(),
          }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: getOutdatedBrowserScript() }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: getLegacyBrowserSupportScript() }}
        />
        {/* A page whose app never starts reloads once, or says so
            (bootstrap/bootWatchdog.ts). Built pages only: the development
            server compiles the app's files as they are first asked for. */}
        {import.meta.env.PROD ? (
          <script
            dangerouslySetInnerHTML={{
              __html: getBootWatchdogScript(getApiBaseUrl()),
            }}
          />
        ) : null}
        <meta name="theme-color" content="#151718" />
        {/* Lets the app be installed and opened with no browser bars, with
            the status bar kept and the back button left to navigate. */}
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="mobile-web-app-capable" content="yes" />
        <link rel="apple-touch-icon" href="/static/app-icon-192.png" />
        {videoPlaybackCdnOrigin ? (
          <link
            rel="preconnect"
            href={videoPlaybackCdnOrigin}
            crossOrigin="anonymous"
          />
        ) : null}
        {apiOrigin ? <link rel="preconnect" href={apiOrigin} /> : null}
        <link rel="icon" type="image/svg+xml" href={procodrrLogoMark} />
        <link
          rel="preload"
          href={manropeFontUrl}
          as="font"
          fetchPriority="high"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `${getOauthDialogReturnScript()}${getOauthPopupHandoffScript()}${getLoginDialogSnapshotScript(OAUTH_REDIRECT_RESULT_STORAGE_KEY)}${getSessionPresenceBootstrapScript()}${getProfileHintBootstrapScript()}${getNavigationOriginBootstrapScript()}${getLessonMenuSectionBootstrapScript()}${getCourseCardsEarlyStateBootstrapScript()}${getCoursePricesEarlyBootstrapScript()}${getLearnerStartedBootstrapScript()}${getHomeHintBootstrapScript()}${getLearnerHomeSnapshotBootstrapScript()}${getSidebarShellBootstrapScript()}${getSidebarCollapsedMarkupBootstrapScript()}${getSidebarPresentationBootstrapScript()}${getLearningShellBootstrapScript()}${getLearningPlayerBootstrapScript()}${getPlayerThemeBootstrapScript()}${getLessonPageEarlyStateScript()}${getCurriculumEarlyScrollScript()}`,
          }}
        />
        <Meta />
        <script
          dangerouslySetInnerHTML={{
            __html: `${getPlaybackBootstrapHeadStartScript(getApiBaseUrl())}${getPriceRegionBootstrapScript(getApiBaseUrl())}${getCurrentUserHeadStartScript(getApiBaseUrl())}${getWorkerUpdateScript()}${getStartupModulesScript()}`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: getEarlyHlsPreloadInlineScript(
              EARLY_HLS_PRELOAD_URL_PLACEHOLDER,
            ),
          }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: appearanceBootstrapScript }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: customThemeBootstrapScript }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: getAppFontBootstrapScript(APP_FONT_FILES),
          }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: getReadingModeBootstrapScript() }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: getSurfaceDepthBootstrapScript() }}
        />
        <script dangerouslySetInnerHTML={{ __html: getCutoutSideScript() }} />
        <script
          dangerouslySetInnerHTML={{ __html: getScrollbarBootstrapScript() }}
        />
        <script
          dangerouslySetInnerHTML={{ __html: getIosViewportScaleScript() }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: getControlRadiusBootstrapScript(),
          }}
        />
        {shouldPreloadAcademyRoute ? (
          <>
            <link
              rel="modulepreload"
              href={`${import.meta.env.BASE_URL}src/routes/academy-layout.tsx?import`}
            />
            <link
              rel="modulepreload"
              href={`${import.meta.env.BASE_URL}src/CoursesPage.tsx`}
            />
          </>
        ) : null}
        <link rel="stylesheet" href={appBaseStylesheet} />
        <link
          rel="stylesheet"
          href={defaultAcademyPaletteStyles.dark}
          data-academy-palette-style={DEFAULT_ACADEMY_THEME}
          data-academy-palette-mode="dark"
        />
        <link
          rel="stylesheet"
          href={defaultAcademyPaletteStyles.light}
          data-academy-palette-style={DEFAULT_ACADEMY_THEME}
          data-academy-palette-mode="light"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: getAcademyPaletteStylesheetBootstrapScript(),
          }}
        />
        <Links />
        {/* The login address only ever leads on to a page with the login
            pop-up over it, the home page for most visitors. Its code is
            asked for with this document, so it is loading while the session
            check is still out, not only after the check has answered. */}
        {pathname === "/login" ? <PrefetchPageLinks page="/" /> : null}
      </head>
      <body {...initialLayoutDomState.bodyAttributes}>
        <div id="root">
          {/* Above every route element (the app, its error screen and the
              hydration fallback), so none of them unmounts the native
              connection. Renders no markup of its own. */}
          <NativeBridgeProvider
            endpointName={NATIVE_BRIDGE_NAME}
            options={NATIVE_BRIDGE_OPTIONS}
          >
            {children}
          </NativeBridgeProvider>
        </div>
        <Scripts />
        <ReadingModeEffects />
      </body>
    </html>
  );
}

export const meta = () => [
  { title: "ProCodrr \u00B7 Learn, build, and keep moving" },
  {
    name: "description",
    content:
      "Continue your courses, track learning progress, and explore practical developer education in ProCodrr.",
  },
];

export async function loader({ request, params }: Route.LoaderArgs) {
  if (process.env.VEO_REACT_ROUTER_BUILD !== "true") {
    if (!import.meta.env.DEV) return null;
    const { loadDevelopmentHomePageData } =
      await import("./routes/academyStaticPageData");
    return loadDevelopmentHomePageData(request);
  }

  const { loadAcademyStaticPageData } =
    await import("./routes/academyStaticPageData");
  return loadAcademyStaticPageData(request, params.courseSlug);
}

export function HydrateFallback() {
  const matches = useMatches();
  // The auth pages (login, register, two-factor setup, OAuth callback) show
  // their frame with the loading card while the session check is out, so
  // they do not paint an empty canvas. The auth layout cannot export this
  // itself: React Router allows HydrateFallback only on the root route
  // while the dev server runs without prerendering.
  if (matches.some(({ id }) => id === "auth-layout")) {
    return (
      <AuthPageFrame>
        <AppLoadingScreen variant="embedded" />
      </AuthPageFrame>
    );
  }
  // Wait for the academy route to mount before rendering its page-level
  // loading state. A root-level skeleton would cover the real sidebar/layout.
  return <div aria-hidden="true" className="min-h-dvh bg-(--canvas)" />;
}

/**
 * Asks the native app once which platform it is and logs the answer, or that
 * the page is not running inside the app. Shows the connection works.
 */
function useNativePlatformLog() {
  // StrictMode runs effects twice in development; ask once.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    getPlatform().then(
      (platform) =>
        platform
          ? console.log("[NativeBridge] platform()", platform)
          : console.info(
              "[NativeBridge] Not available: not inside the native app.",
            ),
      (error: unknown) =>
        console.warn("[NativeBridge] platform() failed:", error),
    );
  }, []);
}

function SessionInitializer({ children }: { children: ReactNode }) {
  useCurrentUser();
  return <>{children}</>;
}

function HydrationMarker() {
  useLayoutEffect(() => {
    applySidebarShellToDocument(getInitialSidebarShellState());
    applyLearningShellToDocument(getInitialLearningShellState());
    const root = document.documentElement;
    const compactNavigation = window.__VEO_BOOTSTRAP__?.navigation?.compact;
    if (typeof compactNavigation === "boolean") {
      root.dataset.navigationLayout = compactNavigation ? "compact" : "wide";
    }
    root.dataset.appHydrated = "true";
    const removeTabFocusListeners = installTabFocusVisibility(root);
    const removeChunkReloadHandler = installChunkReloadHandler();
    registerSegmentCacheReclaimer();
    const cancelRenderingCheck = markSoftwareRendering(root);
    const stopMarkingLessonPlaying = markLessonPlaying(root);
    const stopMarkingPageScrolling = markPageScrolling(root);
    // What "the app opens as it was left" kept on this device: no more.
    forgetDeviceCopies();

    return () => {
      stopMarkingLessonPlaying();
      stopMarkingPageScrolling();
      cancelRenderingCheck();
      removeChunkReloadHandler();
      removeTabFocusListeners();
      root.dataset.appHydrated = "false";
      root.dataset.tabNavigation = "false";
    };
  }, []);
  return null;
}

/**
 * Shown in place of the app when a screen throws while rendering, instead
 * of the router's bare default error page. A failure to load a screen's
 * files — a tab left open across a deploy — reloads once for the new build.
 */
export function ErrorBoundary() {
  const error = useRouteError();
  const isStaleBuild = isChunkLoadError(error);

  // Video uploads keep running behind this screen; reloading would lose them.
  const uploading = useSyncExternalStore(
    subscribeLessonVideoUploads,
    () => hasActiveLessonVideoUpload(),
    () => false,
  );

  // Without a connection no file loads: that is not an update.
  const online = useOnlineStatus();
  const offline = isStaleBuild && !online;

  useEffect(() => {
    if (!isStaleBuild || uploading) return undefined;
    // Does nothing while offline: then it waits for the connection.
    const reload = () => void reloadOnceForNewBuild();
    reload();
    return onBackOnline(reload);
  }, [isStaleBuild, uploading]);

  const isNotFound = isRouteErrorResponse(error) && error.status === 404;
  const title = isNotFound
    ? "Page not found"
    : offline
      ? "You're offline"
      : isStaleBuild
        ? "A new version is available"
        : "Something went wrong";
  const message = isNotFound
    ? "The page you were looking for does not exist or has moved."
    : offline
      ? uploading
        ? "This page needs a connection to open. Your video uploads are still running; this page reloads when they finish."
        : "This page needs a connection to open. Reload once you're back online."
      : isStaleBuild
        ? uploading
          ? "This tab was open during an update. Your video uploads are still running; this page reloads when they finish."
          : "This tab was open during an update. Reload to continue."
        : "This screen could not be shown. Reloading usually fixes it; your saved work is not affected.";

  return (
    <main className="grid min-h-dvh place-items-center bg-(--canvas) px-6 text-(--text)">
      <div className="max-w-md text-center">
        {isStaleBuild ? null : (
          <OctopusIllustration
            kind={isNotFound ? "not-found" : "went-wrong"}
            className="mx-auto mb-6 h-36 w-auto"
          />
        )}
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-(--muted)">{message}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex h-10 items-center justify-center rounded-lg bg-(--accent) px-4 text-sm font-semibold text-(--on-accent) hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            Reload
          </button>
          <a
            href="/"
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[color-mix(in_srgb,var(--text)_14%,transparent)] px-4 text-sm font-semibold text-(--text) hover:bg-(--hover)"
          >
            Go to home
          </a>
        </div>
      </div>
    </main>
  );
}

/**
 * A new build that waited (see chunk-reload.ts) is loaded right after a
 * change of page, when nothing would be lost by it.
 */
function NewBuildOnPageChange() {
  const { pathname } = useLocation();
  const shownRef = useRef(pathname);
  useEffect(() => {
    if (shownRef.current === pathname) return undefined;
    shownRef.current = pathname;
    // Not on the way into a lesson: its video is not there yet to be seen.
    if (opensLessonPlayer(pathname)) return undefined;
    // After the new page has taken over (a lesson leaves for its mini player).
    const timer = window.setTimeout(takeWaitingBuild, 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  return null;
}

export default function Root() {
  // Whatever the app cuts off with an ellipsis shows in full on hover.
  useTruncatedTextTitles();
  useNativePlatformLog();
  return (
    <QueryProvider>
      <HydrationMarker />
      <NewBuildOnPageChange />
      <SessionInitializer>
        <GlobalGoogleOneTap />
        <AnalyticsPageViews />
        <AnalyticsIdentity />
        <VisitCapture />
        <PushDeviceRegistration />
        <NotificationTapHandler />
        <SystemBarsSync />
        <EditorTheme />
        <WaitingActions />
        <KeptSubmits />
        <Outlet />
      </SessionInitializer>
    </QueryProvider>
  );
}
