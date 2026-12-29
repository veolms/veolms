import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import { scrollApplicationTo } from "../../../shell/applicationScroll";
import {
  useLessonDrawerHeroControl,
  type LessonDrawerHeroControlProps,
} from "../../useLessonDrawerHeroControl";
import type { LessonDrawerViewportBounds } from "../../useLessonDrawerHeroControl";
import type { SheetHandle } from "@/components/sheet/sheetController";
import type { CurriculumHandle } from "../../Curriculum";
import { lessonDrawerBoxStyle } from "../lessonDrawerBox";
import { useStickyBarSheetDrag } from "../../useStickyBarSheetDrag";
import { COURSE_CONTENT_DRAWER_QUERY } from "../workspaceConstants";
import type { TouchEvent as ReactTouchEvent } from "react";

/** The player's Lessons button and the lesson title. */
const LESSONS_OPENERS =
  "#learning-course-content-trigger, [data-course-lessons-presentation]";

export interface UseLessonDrawerControlsArgs {
  /** The Lessons sheet, opened here in the tap itself. */
  lessonSheet: SheetHandle;
  lessonListRef: RefObject<CurriculumHandle | null>;
  lessonDrawer: boolean;
  setLessonDrawer: Dispatch<SetStateAction<boolean>>;
  mobileLandscapeFullscreen: boolean;
  setMobileLandscapeFullscreen: Dispatch<SetStateAction<boolean>>;
  fullscreenLessonPanelOpen: boolean;
  setFullscreenLessonPanelOpen: Dispatch<SetStateAction<boolean>>;
  setFullscreenVideoWidthPreviewPercent: Dispatch<
    SetStateAction<number | null>
  >;
  setFullscreenCurriculumFocusRequest: Dispatch<SetStateAction<number>>;
  lessonDrawerForcedFloating: boolean;
  setLessonDrawerForcedFloating: Dispatch<SetStateAction<boolean>>;
  lessonDrawerSnapPoint: string | number | null;
  setLessonDrawerSnapPoint: Dispatch<SetStateAction<string | number | null>>;
  lessonDrawerCollapsedSnapPoint: number;
  setLessonDrawerCollapsedSnapPoint: Dispatch<SetStateAction<number>>;
  setLessonDrawerViewportBounds: Dispatch<
    SetStateAction<LessonDrawerViewportBounds | null>
  >;
  floatingLessonDrawerWidth: number;
  phoneLessonDrawer: boolean;
  setCurriculumFocusRequest: Dispatch<SetStateAction<number>>;
  curriculumCollapsed: boolean;
  setCurriculumCollapsed: Dispatch<SetStateAction<boolean>>;
  setTheaterMode: Dispatch<SetStateAction<boolean>>;
  theaterMode: boolean;
  playerWrapRef: RefObject<HTMLDivElement | null>;
  lessonDrawerScrollportRef: RefObject<HTMLElement | null>;
  previousFocusRef: RefObject<HTMLElement | null>;
  lessonDrawerSkipFinalFocusRef: RefObject<boolean>;
  isCourseContentDrawerLayout: () => boolean;
  getLessonDrawerCollapsedSnapPoint: () => number;
  getLessonDrawerViewportBounds: (preferredWidth: number) => {
    top: number;
    bottom: number;
    borderRadius: string;
    left: number;
    width: number;
  } | null;
}

export interface UseLessonDrawerControlsResult {
  /** Puts the closed Lessons sheet where it would open now. */
  placeLessonSheet: () => void;
  toggleTheaterMode: () => void;
  openLessonDrawer: () => void;
  openLessonDrawerInPlace: () => void;
  closeLessonDrawer: () => void;
  toggleLessonDrawerFromPlayer: (presentation: "drawer" | "side") => void;
  handleMobileLandscapeFullscreenChange: (active: boolean) => void;
  closeFullscreenLessonPanel: () => void;
  openFloatingLessonDrawer: () => void;
  lessonDrawerHeroControlProps: LessonDrawerHeroControlProps;
  handleLessonDrawerTouchStartCapture: (
    event: ReactTouchEvent<HTMLElement>,
  ) => void;
}

export function useLessonDrawerControls({
  lessonSheet,
  lessonListRef,
  lessonDrawer,
  setLessonDrawer,
  mobileLandscapeFullscreen,
  setMobileLandscapeFullscreen,
  fullscreenLessonPanelOpen,
  setFullscreenLessonPanelOpen,
  setFullscreenVideoWidthPreviewPercent,
  setFullscreenCurriculumFocusRequest,
  lessonDrawerForcedFloating,
  setLessonDrawerForcedFloating,
  lessonDrawerSnapPoint,
  setLessonDrawerSnapPoint,
  lessonDrawerCollapsedSnapPoint,
  setLessonDrawerCollapsedSnapPoint,
  setLessonDrawerViewportBounds,
  floatingLessonDrawerWidth,
  phoneLessonDrawer,
  setCurriculumFocusRequest,
  curriculumCollapsed,
  setCurriculumCollapsed,
  setTheaterMode,
  theaterMode,
  playerWrapRef,
  lessonDrawerScrollportRef,
  previousFocusRef,
  lessonDrawerSkipFinalFocusRef,
  isCourseContentDrawerLayout,
  getLessonDrawerCollapsedSnapPoint,
  getLessonDrawerViewportBounds,
}: UseLessonDrawerControlsArgs): UseLessonDrawerControlsResult {
  const toggleTheaterMode = useCallback(() => {
    lessonSheet.close();
    setLessonDrawer(false);
    setLessonDrawerForcedFloating(false);
    setLessonDrawerViewportBounds(null);
    const nextMode = !theaterMode;
    setTheaterMode(nextMode);

    if (nextMode) {
      window.requestAnimationFrame(() => {
        scrollApplicationTo({
          top: 0,
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? "auto"
            : "smooth",
        });
      });
    }
  }, [
    theaterMode,
    lessonSheet,
    setLessonDrawer,
    setLessonDrawerForcedFloating,
    setLessonDrawerViewportBounds,
    setTheaterMode,
  ]);

  /** Where the sheet would open now. Reads layout. */
  const readSheetPlace = useCallback(() => {
    const collapsed = phoneLessonDrawer
      ? getLessonDrawerCollapsedSnapPoint()
      : null;
    const bounds = getLessonDrawerViewportBounds(floatingLessonDrawerWidth);
    const box = lessonDrawerBoxStyle({
      phone: phoneLessonDrawer,
      collapsedSnapPoint: collapsed ?? 0,
      bounds,
      floatingWidth: floatingLessonDrawerWidth,
    });
    return { collapsed, bounds, box };
  }, [
    floatingLessonDrawerWidth,
    getLessonDrawerCollapsedSnapPoint,
    getLessonDrawerViewportBounds,
    phoneLessonDrawer,
  ]);

  const placeLessonSheet = useCallback(() => {
    if (isCourseContentDrawerLayout()) lessonSheet.place(readSheetPlace().box);
  }, [isCourseContentDrawerLayout, lessonSheet, readSheetPlace]);

  // Opens the sheet in the tap; the page hears of it once the sheet has
  // come to rest (`tell`). Everything read is read before anything is written.
  const openSheet = useCallback(
    (scrollTarget: "current" | "keep", forcedFloating: boolean) => {
      const { collapsed, bounds, box } = readSheetPlace();
      // A tap on iPhone leaves the focus on the page: nothing to go back to.
      const focused = document.activeElement as HTMLElement | null;
      previousFocusRef.current = focused === document.body ? null : focused;
      if (scrollTarget === "current") lessonListRef.current?.placeAtLesson();
      lessonSheet.open({
        snapPoints: collapsed === null ? undefined : [collapsed, 1],
        snapPoint: collapsed ?? undefined,
        box,
        overBars: phoneLessonDrawer,
        tell: () => {
          setFullscreenLessonPanelOpen(false);
          setLessonDrawerForcedFloating(forcedFloating);
          if (collapsed !== null) {
            setLessonDrawerCollapsedSnapPoint(collapsed);
            setLessonDrawerSnapPoint(collapsed);
          }
          setLessonDrawerViewportBounds(bounds);
          setLessonDrawer(true);
        },
      });
    },
    [
      lessonListRef,
      lessonSheet,
      phoneLessonDrawer,
      previousFocusRef,
      readSheetPlace,
      setFullscreenLessonPanelOpen,
      setLessonDrawer,
      setLessonDrawerCollapsedSnapPoint,
      setLessonDrawerForcedFloating,
      setLessonDrawerSnapPoint,
      setLessonDrawerViewportBounds,
    ],
  );

  const showLessonDrawer = useCallback(
    (scrollTarget: "current" | "keep") => {
      if (isCourseContentDrawerLayout()) {
        openSheet(scrollTarget, false);
        return;
      }
      setFullscreenLessonPanelOpen(false);
      setLessonDrawerForcedFloating(false);
      setCurriculumCollapsed(false);
      if (scrollTarget === "current") {
        setCurriculumFocusRequest((request) => request + 1);
      }
    },
    [
      isCourseContentDrawerLayout,
      openSheet,
      setCurriculumCollapsed,
      setCurriculumFocusRequest,
      setFullscreenLessonPanelOpen,
      setLessonDrawerForcedFloating,
    ],
  );

  const openLessonDrawer = useCallback(
    () => showLessonDrawer("current"),
    [showLessonDrawer],
  );

  // The lesson title opens the course content without moving its list.
  // Clicked again while the content is already open, it brings the lecture
  // that is playing into view.
  const openLessonDrawerInPlace = useCallback(() => {
    const alreadyOpen = isCourseContentDrawerLayout()
      ? lessonSheet.isOpen
      : !curriculumCollapsed;
    showLessonDrawer(alreadyOpen ? "current" : "keep");
  }, [
    curriculumCollapsed,
    isCourseContentDrawerLayout,
    lessonSheet,
    showLessonDrawer,
  ]);

  const closeLessonDrawer = useCallback(() => {
    // Also a sheet the page has not yet heard of.
    lessonSheet.close();
    setLessonDrawer(false);
    setLessonDrawerForcedFloating(false);
  }, [lessonSheet, setLessonDrawer, setLessonDrawerForcedFloating]);

  // Read when the player's Lessons button is pressed, not a dependency of
  // the handler: a new handler re-registered the player with the app layout
  // as a phone turned sideways in full screen, and the layout's urgent
  // re-render held up the turned screen.
  const mobileLandscapeFullscreenRef = useRef(mobileLandscapeFullscreen);
  useLayoutEffect(() => {
    mobileLandscapeFullscreenRef.current = mobileLandscapeFullscreen;
  }, [mobileLandscapeFullscreen]);

  const toggleLessonDrawerFromPlayer = useCallback(
    (presentation: "drawer" | "side") => {
      // In full screen with the lessons beside the video (a phone turned
      // sideways, or a computer at any width: a zoomed-in laptop is as
      // narrow as a tablet), they open inside full screen, beside the
      // video. The page's drawer and side panel are outside it, out of
      // sight.
      if (mobileLandscapeFullscreenRef.current) {
        closeLessonDrawer();
        if (!fullscreenLessonPanelOpen) {
          setFullscreenCurriculumFocusRequest((request) => request + 1);
        }
        setFullscreenLessonPanelOpen(!fullscreenLessonPanelOpen);
        return;
      }

      if (presentation === "side" && !isCourseContentDrawerLayout()) {
        closeLessonDrawer();
        setFullscreenLessonPanelOpen(false);
        if (curriculumCollapsed) {
          setCurriculumFocusRequest((request) => request + 1);
        }
        setCurriculumCollapsed((collapsed) => !collapsed);
        return;
      }

      // Opens at the lesson being played, as the side panel does. It asked
      // for the top of the list, and the list was put at the lesson and
      // sent back to the top a frame later (9 Dec 2026).
      if (lessonSheet.isOpen) closeLessonDrawer();
      else openLessonDrawer();
    },
    [
      closeLessonDrawer,
      curriculumCollapsed,
      fullscreenLessonPanelOpen,
      isCourseContentDrawerLayout,
      lessonSheet,
      openLessonDrawer,
      setCurriculumCollapsed,
      setCurriculumFocusRequest,
      setFullscreenCurriculumFocusRequest,
      setFullscreenLessonPanelOpen,
    ],
  );

  const handleMobileLandscapeFullscreenChange = useCallback(
    (active: boolean) => {
      setMobileLandscapeFullscreen(active);
      if (!active) setFullscreenLessonPanelOpen(false);
    },
    [setFullscreenLessonPanelOpen, setMobileLandscapeFullscreen],
  );

  const closeFullscreenLessonPanel = useCallback(() => {
    setFullscreenVideoWidthPreviewPercent(null);
    setFullscreenLessonPanelOpen(false);
  }, [setFullscreenLessonPanelOpen, setFullscreenVideoWidthPreviewPercent]);

  const openFloatingLessonDrawer = useCallback(() => {
    setCurriculumCollapsed(true);
    openSheet("current", true);
  }, [openSheet, setCurriculumCollapsed]);

  // A finger down on a button that opens the lessons: the closed sheet gets
  // ready, so the tap itself has little left to do. The player's button is
  // in the player, so it is listened for here.
  useEffect(() => {
    const prepare = ({ target }: PointerEvent) => {
      if (
        target instanceof Element &&
        target.closest(LESSONS_OPENERS) &&
        !mobileLandscapeFullscreenRef.current &&
        isCourseContentDrawerLayout()
      )
        lessonSheet.prepare(readSheetPlace().box);
    };
    const cancel = () => lessonSheet.cancelPrepare();
    document.addEventListener("pointerdown", prepare, true);
    document.addEventListener("pointercancel", cancel, true);
    return () => {
      document.removeEventListener("pointerdown", prepare, true);
      document.removeEventListener("pointercancel", cancel, true);
    };
  }, [isCourseContentDrawerLayout, lessonSheet, readSheetPlace]);

  const lessonDrawerHeroControlProps = useLessonDrawerHeroControl({
    open: lessonDrawer,
    expanded: lessonDrawerSnapPoint === 1,
    onExpand: () => setLessonDrawerSnapPoint(1),
    onCollapse: () => setLessonDrawerSnapPoint(lessonDrawerCollapsedSnapPoint),
    onClose: closeLessonDrawer,
  });
  const handleLessonDrawerTouchStartCapture = useStickyBarSheetDrag(
    lessonDrawerScrollportRef,
    phoneLessonDrawer,
  );

  useEffect(() => {
    if (!lessonDrawer) return undefined;
    const compactWorkspace = window.matchMedia(COURSE_CONTENT_DRAWER_QUERY);
    const appShell =
      playerWrapRef.current?.closest(".courses-app") ??
      document.querySelector(".courses-app");
    let resizeTimer: number | null = null;

    const syncDrawerGeometry = () => {
      if (!isCourseContentDrawerLayout() && !lessonDrawerForcedFloating) {
        setLessonDrawerViewportBounds(null);
        return;
      }

      setLessonDrawerViewportBounds(
        getLessonDrawerViewportBounds(floatingLessonDrawerWidth),
      );
      if (!phoneLessonDrawer) return;
      const collapsedSnapPoint = getLessonDrawerCollapsedSnapPoint();
      setLessonDrawerCollapsedSnapPoint(collapsedSnapPoint);
      setLessonDrawerSnapPoint((currentSnapPoint) =>
        currentSnapPoint === 1 ? 1 : collapsedSnapPoint,
      );
    };

    const scheduleCollapsedSnapPoint = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        syncDrawerGeometry();
      }, 120);
    };

    const syncWorkspaceLayout = () => {
      if (!isCourseContentDrawerLayout() && !lessonDrawerForcedFloating) {
        lessonDrawerSkipFinalFocusRef.current = true;
        lessonSheet.close();
        setLessonDrawer(false);
        setLessonDrawerForcedFloating(false);
        setLessonDrawerViewportBounds(null);
        return;
      }
      scheduleCollapsedSnapPoint();
    };

    // The page hears of the sheet when it has come to rest: a screen that
    // turned in the slide may by now show the lessons beside the video.
    if (isCourseContentDrawerLayout() || lessonDrawerForcedFloating)
      syncDrawerGeometry();
    else syncWorkspaceLayout();
    const playerResizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(scheduleCollapsedSnapPoint);
    if (playerWrapRef.current)
      playerResizeObserver?.observe(playerWrapRef.current);

    compactWorkspace.addEventListener("change", syncWorkspaceLayout);
    const appShellObserver =
      typeof MutationObserver === "undefined" || !appShell
        ? null
        : new MutationObserver(syncWorkspaceLayout);
    if (appShell && appShellObserver) {
      appShellObserver.observe(appShell, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
    window.addEventListener("resize", scheduleCollapsedSnapPoint);
    window.visualViewport?.addEventListener(
      "resize",
      scheduleCollapsedSnapPoint,
    );
    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      playerResizeObserver?.disconnect();
      compactWorkspace.removeEventListener("change", syncWorkspaceLayout);
      appShellObserver?.disconnect();
      window.removeEventListener("resize", scheduleCollapsedSnapPoint);
      window.visualViewport?.removeEventListener(
        "resize",
        scheduleCollapsedSnapPoint,
      );
    };
  }, [
    getLessonDrawerCollapsedSnapPoint,
    getLessonDrawerViewportBounds,
    floatingLessonDrawerWidth,
    isCourseContentDrawerLayout,
    lessonDrawer,
    lessonDrawerForcedFloating,
    lessonSheet,
    phoneLessonDrawer,
    lessonDrawerSkipFinalFocusRef,
    playerWrapRef,
    setLessonDrawer,
    setLessonDrawerCollapsedSnapPoint,
    setLessonDrawerForcedFloating,
    setLessonDrawerSnapPoint,
    setLessonDrawerViewportBounds,
  ]);
  return {
    placeLessonSheet,
    toggleTheaterMode,
    openLessonDrawer,
    openLessonDrawerInPlace,
    closeLessonDrawer,
    toggleLessonDrawerFromPlayer,
    handleMobileLandscapeFullscreenChange,
    closeFullscreenLessonPanel,
    openFloatingLessonDrawer,
    lessonDrawerHeroControlProps,
    handleLessonDrawerTouchStartCapture,
  };
}
